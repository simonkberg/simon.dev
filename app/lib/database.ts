import "server-only";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import type { z } from "zod";

import type {
  Result,
  Statement as PostgresStatement,
  TransactionOptions,
  Value,
} from "@/lib/postgres";

export type { Value };
export type QueryResult<T = never> = { rows: T[]; rowsAffected: number };

/** A statement's rows are read only through its `rows` schema: one without returns none. */
export type Statement<T = unknown> = PostgresStatement & {
  rows?: z.ZodType<T>;
};
export type BatchResults<T extends readonly Statement[]> = {
  -readonly [K in keyof T]: T[K] extends { rows: z.ZodType<infer R> }
    ? QueryResult<R>
    : QueryResult;
};

// Hidden from Turbopack, to keep durable cache keys; cache-handler/index.ts has it shipped.
async function connection() {
  const path = join(process.cwd(), "app/lib/postgres.ts");
  const { clientFromEnv }: typeof import("@/lib/postgres") = await import(
    /* turbopackIgnore: true */ pathToFileURL(path).href
  );
  const client = clientFromEnv();
  if (!client) throw new Error("DATABASE_URL names no database");
  return client;
}

/** Reads a statement's result through its schema. */
export function parseResult<T>(
  { rows, rowsAffected }: Result,
  { sql, rows: schema }: Statement<T>,
): QueryResult<T> {
  // Else a read that forgot its schema would look like one that found nothing.
  if (!schema) {
    if (rows.length > 0) {
      throw new Error(`Postgres returned rows without a schema in ${sql}`);
    }
    return { rows: [], rowsAffected };
  }
  try {
    return { rows: rows.map((row) => schema.parse(row)), rowsAffected };
  } catch (cause) {
    throw new Error(`Postgres rows didn't match in ${sql}`, { cause });
  }
}

export async function query<T = never>(
  statement: Statement<T>,
): Promise<QueryResult<T>> {
  const client = await connection();
  return parseResult(await client.query(statement), statement);
}

/** Runs the statements in one transaction: all of them apply, or none. */
export async function batch<const T extends readonly Statement[]>(
  statements: T,
  options?: TransactionOptions,
): Promise<BatchResults<T>> {
  const client = await connection();
  // Rows are read once the batch has committed, so a mismatch leaves its writes standing.
  const results = await client.transaction(statements, options);
  return statements.map((statement, index) =>
    parseResult(results[index]!, statement),
  ) as BatchResults<T>;
}

/** Hears a channel's notifications for good; use it through `channel`, which parses them. */
export async function listen(
  channel: string,
  onNotify: (payload: string) => void,
  onListen?: () => void,
): Promise<void> {
  const client = await connection();
  client.listen(channel, onNotify, onListen);
}
