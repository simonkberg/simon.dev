import { environmentDatabase } from "./environment.ts";
import { base64Bytes, type Entry, type Store } from "./handler.ts";

type Value = string | number | null;
type Row = Record<string, Value>;
export type Statement = { sql: string; args?: Value[] };
/**
 * Runs statements in one round trip, each in its own transaction, and returns each one's rows
 * or its error: one failing leaves the others applied.
 */
export type Execute = (
  statements: Statement[],
) => Promise<Array<Row[] | Error>>;

const TIMEOUT_MS = 5000;
const PRUNE_MS = 60 * 60 * 1000;
// A page's cached calls finish in a burst; one request each would queue past the timeout.
const MAX_BATCH_STATEMENTS = 100;
const MAX_BATCH_BYTES = 2 * 1024 * 1024;

type Encoded = { type: string; value?: string | number };
type PipelineResult =
  | {
      type: "ok";
      response: { result: { cols: { name: string }[]; rows: Encoded[][] } };
    }
  | { type: "error"; error: { message: string } };

function encode(value: Value): Encoded {
  if (value === null) return { type: "null" };
  if (typeof value === "string") return { type: "text", value };
  if (Number.isInteger(value)) return { type: "integer", value: String(value) };
  return { type: "float", value };
}

function decode(value: Encoded | undefined): Value {
  if (value?.type === "integer") return Number(value.value);
  return value?.value ?? null;
}

/** Runs statements over Turso's HTTP pipeline, with its own connection settings. */
export function tursoExecute(url: string, token: string): Execute {
  const endpoint = `${url.replace(/^(libsql|turso):/, "https:").replace(/\/$/, "")}/v2/pipeline`;
  return async (statements) => {
    const requests: object[] = statements.map(({ sql, args = [] }) => ({
      type: "execute",
      stmt: { sql, args: args.map(encode) },
    }));
    requests.push({ type: "close" });
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ requests }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(
        `Turso API error: ${response.status} ${response.statusText}`,
      );
    }
    // A proxy's page answering 200 has no results, which reads as none.
    const body = (await response.json()) as { results?: PipelineResult[] };
    return statements.map((_, index) => {
      const result = body.results?.[index];
      if (result?.type !== "ok") {
        return new Error(
          `Turso query error: ${result?.error.message ?? "no result"}`,
        );
      }
      const { cols, rows } = result.response.result;
      return rows.map((row) =>
        Object.fromEntries(
          cols.map(({ name }, column) => [name, decode(row[column])]),
        ),
      );
    });
  };
}

async function run(execute: Execute, sql: string, args?: Value[]) {
  const [rows = []] = await execute([{ sql, args }]);
  if (rows instanceof Error) throw rows;
  return rows;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS cache_entries (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    tags TEXT NOT NULL,
    stale INTEGER NOT NULL,
    timestamp INTEGER NOT NULL,
    revalidate INTEGER NOT NULL,
    expires_at INTEGER
  )`,
  `CREATE INDEX IF NOT EXISTS cache_entries_expires_at ON cache_entries (expires_at)`,
];

function toEntry(row: Row): Entry {
  const timestamp = Number(row["timestamp"]);
  const expiresAt = row["expiresAt"];
  return {
    value: Uint8Array.fromBase64(String(row["value"])),
    tags: JSON.parse(String(row["tags"])) as string[],
    stale: Number(row["stale"]),
    timestamp,
    revalidate: Number(row["revalidate"]),
    expire:
      expiresAt === null ? Infinity : (Number(expiresAt) - timestamp) / 1000,
  };
}

type Queued = {
  statement: Statement;
  bytes: number;
  done: PromiseWithResolvers<Row[]>;
};

function writeStatement(key: string, entry: Entry): Statement {
  const { value } = entry;
  // Next's timestamps carry fractions of a millisecond, which SQLite would keep as REAL.
  const timestamp = Math.floor(entry.timestamp);
  const expiresAt = Number.isFinite(entry.expire)
    ? Math.floor(timestamp + entry.expire * 1000)
    : null;
  return {
    sql: `INSERT INTO cache_entries
      (key, value, tags, stale, timestamp, revalidate, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, tags = excluded.tags,
        stale = excluded.stale, timestamp = excluded.timestamp,
        revalidate = excluded.revalidate, expires_at = excluded.expires_at
      WHERE excluded.timestamp >= cache_entries.timestamp`,
    args: [
      key,
      Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString(
        "base64",
      ),
      JSON.stringify(entry.tags),
      entry.stale,
      timestamp,
      entry.revalidate,
      expiresAt,
    ],
  };
}

function batches(statements: Queued[]): Queued[][] {
  const result: Queued[][] = [];
  let batch: Queued[] = [];
  let bytes = 0;
  for (const statement of statements) {
    if (
      batch.length === MAX_BATCH_STATEMENTS ||
      (batch.length > 0 && bytes + statement.bytes > MAX_BATCH_BYTES)
    ) {
      result.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(statement);
    bytes += statement.bytes;
  }
  result.push(batch);
  return result;
}

/**
 * Keeps entries in a `cache_entries` table it makes itself, so the cache needs nothing from
 * the app's migrations. Reads go out as they come; writes wait for the batch before. Prunes
 * expired rows hourly.
 */
export function sqlStore(execute: Execute): Store {
  let ready: Promise<void> | undefined;
  const setup = () => {
    ready ??= (async () => {
      for (const result of await execute(SCHEMA.map((sql) => ({ sql })))) {
        if (result instanceof Error) throw result;
      }
      // Every replica prunes: an hourly indexed DELETE costs less than a lock round trip.
      setInterval(() => {
        prune(execute).catch((err: unknown) => {
          console.warn(`Failed to prune the remote cache: ${String(err)}`);
        });
      }, PRUNE_MS).unref();
    })().catch((err: unknown) => {
      ready = undefined;
      throw err;
    });
    return ready;
  };
  // The schema's round trip overlaps boot rather than the first render.
  setup().catch(() => {});

  // Statements from one turn of the event loop go out as one request per batch.
  const queue = (serial: boolean) => {
    let queued: Queued[] = [];
    let flushing = Promise.resolve();
    const send = async (batch: Queued[]) => {
      try {
        const results = await execute(batch.map(({ statement }) => statement));
        batch.forEach(({ done }, index) => {
          const result = results[index] ?? [];
          if (result instanceof Error) done.reject(result);
          else done.resolve(result);
        });
      } catch (err) {
        batch.forEach(({ done }) => done.reject(err));
      }
    };
    const flush = async () => {
      const statements = queued;
      queued = [];
      if (!serial) {
        await Promise.all(batches(statements).map(send));
        return;
      }
      for (const batch of batches(statements)) await send(batch);
    };
    return async (statement: Statement, bytes = 0) => {
      await setup();
      if (queued.length === 0) {
        setImmediate(() => {
          if (serial) flushing = flushing.then(flush);
          else void flush();
        });
      }
      const done = Promise.withResolvers<Row[]>();
      queued.push({ statement, bytes, done });
      return done.promise;
    };
  };
  const read = queue(false);
  // Writes one batch at a time: a build's burst of parallel 2 MB requests timed out on a fresh fork.
  const write = queue(true);

  return {
    async read(key) {
      const [row] = await read({
        sql: `SELECT value, tags, stale, timestamp, revalidate, expires_at AS expiresAt
          FROM cache_entries WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)`,
        args: [key, Date.now()],
      });
      return row && toEntry(row);
    },

    async write(key, entry) {
      await write(
        writeStatement(key, entry),
        base64Bytes(entry.value.byteLength),
      );
    },
  };
}

/** Drops entries past their expiry, which nothing would read again. */
async function prune(execute: Execute): Promise<void> {
  await run(execute, "DELETE FROM cache_entries WHERE expires_at <= ?", [
    Date.now(),
  ]);
}

/** The app's database, memory only without it. */
export function storeFromEnv(
  env: Record<string, string | undefined>,
): Store | undefined {
  const database = env["TURSO_DATABASE_URL"] ?? "";
  const token = env["TURSO_AUTH_TOKEN"];
  const url = environmentDatabase(database, env["RAILWAY_ENVIRONMENT_NAME"]);
  if (!url || !token || url.includes("{environment}")) return undefined;
  return sqlStore(tursoExecute(url, token));
}
