import { environmentDatabase } from "./environment.ts";
import type { Entry, Store } from "./handler.ts";

type Value = string | number | null;
type Row = Record<string, Value>;
export type Execute = (sql: string, args?: Value[]) => Promise<Row[]>;

const TIMEOUT_MS = 5000;
const PRUNE_MS = 60 * 60 * 1000;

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

/** Runs a statement over Turso's HTTP pipeline, with its own connection settings. */
export function tursoExecute(url: string, token: string): Execute {
  const endpoint = `${url.replace(/^(libsql|turso):/, "https:").replace(/\/$/, "")}/v2/pipeline`;
  return async (sql, args = []) => {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        requests: [
          { type: "execute", stmt: { sql, args: args.map(encode) } },
          { type: "close" },
        ],
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(
        `Turso API error: ${response.status} ${response.statusText}`,
      );
    }
    // A proxy's page answering 200 has no results, which reads as none.
    const body = (await response.json()) as { results?: PipelineResult[] };
    const result = body.results?.[0];
    if (result?.type !== "ok") {
      throw new Error(
        `Turso query error: ${result?.error.message ?? "no result"}`,
      );
    }
    const { cols, rows } = result.response.result;
    return rows.map((row) =>
      Object.fromEntries(
        cols.map(({ name }, index) => [name, decode(row[index])]),
      ),
    );
  };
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

/**
 * Keeps entries in a `cache_entries` table it makes itself, so the cache needs nothing from
 * the app's migrations and can live in a database of its own. Prunes expired rows hourly.
 */
export function sqlStore(execute: Execute): Store {
  let ready: Promise<void> | undefined;
  const setup = () => {
    ready ??= (async () => {
      for (const sql of SCHEMA) await execute(sql);
      // Every replica prunes: an hourly indexed DELETE costs less than a lock round trip.
      setInterval(() => {
        prune(execute).catch((err: unknown) => {
          console.warn("Failed to prune the remote cache", err);
        });
      }, PRUNE_MS).unref();
    })().catch((err: unknown) => {
      ready = undefined;
      throw err;
    });
    return ready;
  };

  return {
    async read(key) {
      await setup();
      const [row] = await execute(
        `SELECT value, tags, stale, timestamp, revalidate, expires_at AS expiresAt
          FROM cache_entries WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)`,
        [key, Date.now()],
      );
      return row && toEntry(row);
    },

    async write(key, entry) {
      await setup();
      const { value } = entry;
      const expiresAt = Number.isFinite(entry.expire)
        ? entry.timestamp + entry.expire * 1000
        : null;
      await execute(
        `INSERT INTO cache_entries
          (key, value, tags, stale, timestamp, revalidate, expires_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (key) DO UPDATE SET value = excluded.value, tags = excluded.tags,
            stale = excluded.stale, timestamp = excluded.timestamp,
            revalidate = excluded.revalidate, expires_at = excluded.expires_at
          WHERE excluded.timestamp >= cache_entries.timestamp`,
        [
          key,
          Buffer.from(
            value.buffer,
            value.byteOffset,
            value.byteLength,
          ).toString("base64"),
          JSON.stringify(entry.tags),
          entry.stale,
          entry.timestamp,
          entry.revalidate,
          expiresAt,
        ],
      );
    },
  };
}

/** Drops entries past their expiry, which nothing would read again. */
export async function prune(execute: Execute): Promise<void> {
  await execute("DELETE FROM cache_entries WHERE expires_at <= ?", [
    Date.now(),
  ]);
}

/** The cache's own database, the app's when it has none: memory only without either. */
export function storeFromEnv(
  env: Record<string, string | undefined>,
): Store | undefined {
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
