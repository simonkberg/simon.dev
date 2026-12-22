// Loaded by Node itself, outside the app's bundle: by the cache handler and by database.ts,
// which share its connections. It imports only modules that import nothing of the app's.
import { type Attributes, SpanKind } from "@opentelemetry/api";
import postgres from "postgres";

import { environmentDatabase } from "./environmentDatabase.ts";
import { inSpan } from "./tracing.ts";

const TIMEOUT_SECONDS = 5;
// Previews share one server, and queries are pipelined, so a few connections go a long way.
const MAX_CONNECTIONS = 5;
// Longer than the scrobble sync's minute, so its polls keep a connection warm for visitors.
const IDLE_SECONDS = 5 * 60;

export type Value =
  | string
  | number
  | boolean
  | null
  | Uint8Array
  | readonly string[]
  | readonly number[];
export type Row = Record<string, unknown>;
export type Statement = { sql: string; args?: Value[] };
export type Result = { rows: Row[]; rowsAffected: number };

export type TransactionOptions = {
  /**
   * Transactions given the same lock run one after another: one can't see what another has
   * yet to commit, so two could otherwise both count a row too few.
   */
  lock?: string;
};

export type Client = {
  query(statement: Statement): Promise<Result>;
  /** Runs the statements in one transaction: all of them apply, or none. */
  transaction(
    statements: readonly Statement[],
    options?: TransactionOptions,
  ): Promise<Result[]>;
};

// Held until the transaction ends.
const lockStatement = (name: string): Statement => ({
  sql: "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
  args: [name],
});

const verbOf = (sql: string) =>
  /^\s*([a-z]+)/i.exec(sql)?.[1]?.toUpperCase() ?? "QUERY";

// As OpenTelemetry names a batch: by the verb its statements share, if they do.
function operationOf(statements: readonly Statement[], batch: boolean): string {
  const verbs = new Set(statements.map(({ sql }) => verbOf(sql)));
  const [verb] = verbs;
  if (!batch) return String(verb);
  return verbs.size === 1 ? `BATCH ${verb}` : "BATCH";
}

export function connect(url: string): Client {
  const sql = postgres(url, {
    max: MAX_CONNECTIONS,
    idle_timeout: IDLE_SECONDS,
    connect_timeout: TIMEOUT_SECONDS,
    query_timeout: TIMEOUT_SECONDS,
    // IF NOT EXISTS sends a notice for each thing that does.
    onnotice: false,
    // Counts and epoch milliseconds, all well within a number's exact range.
    types: { bigint: { to: 20, from: [20], serialize: String, parse: Number } },
  });
  const database = new URL(url).pathname.slice(1);

  function traced<T>(
    statements: readonly Statement[],
    batch: boolean,
    run: () => Promise<T>,
  ): Promise<T> {
    const operation = operationOf(statements, batch);
    const attributes: Attributes = {
      "db.system.name": "postgresql",
      "db.namespace": database,
      "db.operation.name": operation,
      "db.query.text": statements.map((statement) => statement.sql).join(";\n"),
    };
    if (batch) attributes["db.operation.batch.size"] = statements.length;
    return inSpan(
      `${operation} ${database}`,
      { kind: SpanKind.CLIENT, attributes },
      run,
    );
  }

  const toResult = (rows: postgres.RowList<postgres.Row[]>): Result => ({
    rows: [...rows],
    rowsAffected: rows.count,
  });

  // Unprepared, the driver has each query's arguments described first, a round trip of its own.
  const send = (statement: Statement) =>
    sql.unsafe(statement.sql, statement.args, { prepare: true });

  return {
    query: (statement) =>
      traced([statement], false, async () => toResult(await send(statement))),
    transaction: (statements, { lock } = {}) =>
      traced(statements, true, async () => {
        const queries = statements.map(send);
        if (lock !== undefined) queries.unshift(send(lockStatement(lock)));
        const results = await sql.batch(queries);
        return results.slice(-statements.length).map(toResult);
      }),
  };
}

let client: Client | undefined;

/** The app's database, or undefined without a URL for one. */
export function clientFromEnv(): Client | undefined {
  const url = environmentDatabase(
    process.env["DATABASE_URL"] ?? "",
    process.env["RAILWAY_ENVIRONMENT_NAME"],
  );
  if (url) client ??= connect(url);
  return client;
}
