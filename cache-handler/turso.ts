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

type Encoded = { type: string; value?: string | number; base64?: string };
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
    value: Uint8Array.from(Buffer.from(String(row["value"]), "base64")),
    tags: JSON.parse(String(row["tags"])) as string[],
    stale: Number(row["stale"]),
    timestamp,
    revalidate: Number(row["revalidate"]),
    expire:
      expiresAt === null ? Infinity : (Number(expiresAt) - timestamp) / 1000,
  };
}

type Write = {
  statement: Statement;
  bytes: number;
  done: PromiseWithResolvers<void>;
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

function batches(writes: Write[]): Write[][] {
  const result: Write[][] = [];
  let batch: Write[] = [];
  let bytes = 0;
  for (const write of writes) {
    if (
      batch.length === MAX_BATCH_STATEMENTS ||
      (batch.length > 0 && bytes + write.bytes > MAX_BATCH_BYTES)
    ) {
      result.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(write);
    bytes += write.bytes;
  }
  result.push(batch);
  return result;
}

/**
 * Keeps entries in a `cache_entries` table it makes itself, so the cache needs nothing from
 * the app's migrations and can live in a database of its own. Writes made in the same turn
 * of the event loop go out together. Prunes expired rows hourly.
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

  let queued: Write[] = [];
  const flush = () => {
    const writes = queued;
    queued = [];
    for (const batch of batches(writes)) {
      execute(batch.map((write) => write.statement)).then(
        (results) => {
          batch.forEach((write, index) => {
            const result = results[index];
            if (result instanceof Error) write.done.reject(result);
            else write.done.resolve();
          });
        },
        (err: unknown) => batch.forEach((write) => write.done.reject(err)),
      );
    }
  };

  return {
    async read(key) {
      await setup();
      const [row] = await run(
        execute,
        `SELECT value, tags, stale, timestamp, revalidate, expires_at AS expiresAt
          FROM cache_entries WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)`,
        [key, Date.now()],
      );
      return row && toEntry(row);
    },

    async write(key, entry) {
      await setup();
      if (queued.length === 0) setImmediate(flush);
      const done = Promise.withResolvers<void>();
      queued.push({
        statement: writeStatement(key, entry),
        bytes: base64Bytes(entry.value.byteLength),
        done,
      });
      return done.promise;
    },
  };
}

/** Drops entries past their expiry, which nothing would read again. */
export async function prune(execute: Execute): Promise<void> {
  await run(execute, "DELETE FROM cache_entries WHERE expires_at <= ?", [
    Date.now(),
  ]);
}

/** The cache's own database, the app's when it has none: memory only without either. */
export function storeFromEnv(
  env: Record<string, string | undefined>,
): Store | undefined {
  // A build reads other env values than the server (PORT among them), so its keys never match.
  if (env["NEXT_PHASE"] === "phase-production-build") return undefined;
  // As a pair, so a token never goes to the other database's host.
  const own = env["CACHE_DATABASE_URL"] || env["CACHE_AUTH_TOKEN"];
  const token = own ? env["CACHE_AUTH_TOKEN"] : env["TURSO_AUTH_TOKEN"];
  const url = environmentDatabase(
    (own ? env["CACHE_DATABASE_URL"] : env["TURSO_DATABASE_URL"]) ?? "",
    env["RAILWAY_ENVIRONMENT_NAME"],
  );
  if (!url || !token || url.includes("{environment}")) return undefined;
  return sqlStore(tursoExecute(url, token));
}
