import "server-only";
import { z } from "zod";

import { tursoEnv } from "@/lib/env/turso";
import { getGlobal } from "@/lib/global";
import { log } from "@/lib/log";
import {
  type BatchStep,
  decodeRows,
  encodeStatement,
  pipeline,
  type PipelineRequest,
  type Row,
  type Statement as PipelineStatement,
  type StatementResult,
  type Value,
} from "@/lib/tursoPipeline";

// Idle for a while, Turso stalls the next query past the timeout.
const KEEP_WARM_MS = 60_000;

export type { Row, Value };
export type QueryResult<T = never> = {
  rows: T[];
  rowsAffected: number;
  lastInsertRowId: number | null;
};

/** A statement's rows are read only through its `rows` schema: one without returns none. */
export type Statement<T = unknown> = PipelineStatement & {
  rows?: z.ZodType<T>;
};
export type BatchResults<T extends readonly Statement[]> = {
  -readonly [K in keyof T]: T[K] extends { rows: z.ZodType<infer R> }
    ? QueryResult<R>
    : QueryResult;
};

function parseRows<T>(
  rows: Row[],
  schema: z.ZodType<T> | undefined,
  source: string,
): T[] {
  // Else a read that forgot its schema would look like one that found nothing.
  if (!schema) {
    if (rows.length > 0) {
      throw new Error(`Turso returned rows without a schema in ${source}`);
    }
    return [];
  }
  try {
    return rows.map((row) => schema.parse(row));
  } catch (cause) {
    throw new Error(`Turso rows didn't match in ${source}`, { cause });
  }
}

function decodeResult<T>(
  result: StatementResult,
  schema: z.ZodType<T> | undefined,
  source: string,
): QueryResult<T> {
  return {
    rows: parseRows(decodeRows(result), schema, source),
    rowsAffected: result.affected_row_count,
    lastInsertRowId:
      result.last_insert_rowid === null
        ? null
        : Number(result.last_insert_rowid),
  };
}

async function send(request: PipelineRequest) {
  // pipeline answers each request, so the fallback never applies.
  const [response = new Error("Turso query error: no result")] = await pipeline(
    tursoEnv.TURSO_DATABASE_URL,
    tursoEnv.TURSO_AUTH_TOKEN,
    [request],
  );
  if (response instanceof Error) throw response;
  return response;
}

export async function query<T = never>(
  statement: Statement<T>,
): Promise<QueryResult<T>> {
  const response = await send({
    type: "execute",
    stmt: encodeStatement(statement),
  });
  if (response.type !== "execute") {
    throw new Error(`Turso returned unexpected ${response.type} result`);
  }
  return decodeResult(response.result, statement.rows, statement.sql);
}

/** Runs the statements in one request and one transaction: all of them apply, or none. */
export async function batch<const T extends readonly Statement[]>(
  statements: T,
): Promise<BatchResults<T>> {
  const commitStep = statements.length + 1;
  const response = await send({
    type: "batch",
    batch: {
      steps: [
        { stmt: { sql: "BEGIN" } },
        ...statements.map((statement, index): BatchStep => ({
          condition: { type: "ok", step: index },
          stmt: encodeStatement(statement),
        })),
        {
          condition: { type: "ok", step: commitStep - 1 },
          stmt: { sql: "COMMIT" },
        },
        {
          condition: { type: "not", cond: { type: "ok", step: commitStep } },
          stmt: { sql: "ROLLBACK" },
        },
      ],
    },
  });
  if (response.type !== "batch") {
    throw new Error(`Turso returned unexpected ${response.type} result`);
  }

  const { step_results, step_errors } = response.result;
  const steps = [
    "BEGIN",
    ...statements.map((_, index) => `statement ${index + 1}`),
    "COMMIT",
  ];
  const results = steps.map((step, index) => {
    const result = step_results[index];
    const error = step_errors[index];
    if (error || !result) {
      throw new Error(
        `Turso query error in ${step}: ${error?.message ?? "no result"}`,
      );
    }
    // Rows are read once the batch has committed, so a mismatch leaves its writes standing.
    return decodeResult(result, statements[index - 1]?.rows, step);
  });
  return results.slice(1, -1) as BatchResults<T>;
}

export function keepWarm(): void {
  getGlobal("turso-keep-warm", () =>
    setInterval(() => {
      query({ sql: "SELECT 1", rows: z.unknown() }).catch((err: unknown) => {
        log.warn({ err }, "Turso keep-warm query failed");
      });
    }, KEEP_WARM_MS).unref(),
  );
}
