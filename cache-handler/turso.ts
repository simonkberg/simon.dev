import { environmentDatabase } from "../app/lib/environmentDatabase.ts";
import { log } from "../app/lib/log.ts";
import {
  decodeRows,
  encodeStatement,
  pipeline,
  type Row,
  type Statement,
  type Value,
} from "../app/lib/tursoPipeline.ts";
import { base64Bytes, type Entry, type Store } from "./handler.ts";

/**
 * Runs statements in one round trip, each in its own transaction, and returns each one's rows
 * or its error: one failing leaves the others applied.
 */
export type Execute = (
  statements: Statement[],
) => Promise<Array<Row[] | Error>>;

const PRUNE_MS = 60 * 60 * 1000;
// A key in use is renewed once read stale; one left this long past it is dead, such as a
// function's whose code changed.
const UNRENEWED_SECONDS = 7 * 24 * 60 * 60;
// A page's cached calls finish in a burst; one request each would queue past the timeout.
const MAX_BATCH_STATEMENTS = 100;
const MAX_BATCH_BYTES = 2 * 1024 * 1024;

/** Runs statements over Turso's HTTP pipeline, with its own connection settings. */
export function tursoExecute(url: string, token: string): Execute {
  return async (statements) => {
    const results = await pipeline(
      url,
      token,
      statements.map((statement) => ({
        type: "execute",
        stmt: encodeStatement(statement),
      })),
    );
    return results.map((response) => {
      if (response instanceof Error) return response;
      if (response.type !== "execute") {
        return new Error(`Turso returned unexpected ${response.type} result`);
      }
      return decodeRows(response.result);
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
  return {
    value: Uint8Array.fromBase64(String(row["value"])),
    tags: JSON.parse(String(row["tags"])) as string[],
    stale: Number(row["stale"]),
    timestamp,
    revalidate: Number(row["revalidate"]),
    expire: (Number(row["expiresAt"]) - timestamp) / 1000,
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
  const expire = Math.min(entry.expire, entry.revalidate + UNRENEWED_SECONDS);
  const expiresAt = Math.floor(timestamp + expire * 1000);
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

// One commit per batch: each Turso commit took over 100ms, so a build's 100 lone writes
// outlasted the request timeout. A failing statement rolls back only itself.
async function transaction(execute: Execute, statements: Statement[]) {
  const results = await execute([
    { sql: "BEGIN" },
    ...statements,
    { sql: "COMMIT" },
  ]);
  const commit = results.at(-1);
  if (commit instanceof Error) throw commit;
  return results.slice(1, -1);
}

/**
 * Keeps entries in a `cache_entries` table it makes itself, so the cache needs nothing from
 * the app's migrations. Reads go out as they come; writes wait for the batch before and
 * commit together. Prunes expired rows hourly.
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
          log.warn({ err }, "Failed to prune the remote cache");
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
        const statements = batch.map(({ statement }) => statement);
        const results = serial
          ? await transaction(execute, statements)
          : await execute(statements);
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
  // Writes one batch at a time, so their transactions don't wait on each other's locks.
  const write = queue(true);

  return {
    async read(key) {
      const [row] = await read({
        sql: `SELECT value, tags, stale, timestamp, revalidate, expires_at AS expiresAt
          FROM cache_entries WHERE key = ? AND expires_at > ?`,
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
  if (!url || !token) return undefined;
  return sqlStore(tursoExecute(url, token));
}
