// No app imports: the cache handler loads this outside the app's bundle too.
import { type Attributes, SpanKind, SpanStatusCode } from "@opentelemetry/api";
import { z } from "zod";

import { inSpan, untraced } from "./tracing.ts";

const TIMEOUT_MS = 5000;

export type Value = string | number | null;
export type Row = Record<string, Value>;

const valueSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("null") }),
  z.object({ type: z.literal("integer"), value: z.string() }),
  z.object({ type: z.literal("float"), value: z.number() }),
  z.object({ type: z.literal("text"), value: z.string() }),
  z.object({ type: z.literal("blob"), base64: z.string() }),
]);

const stmtResultSchema = z.object({
  cols: z.array(z.object({ name: z.string().nullable() })),
  rows: z.array(z.array(valueSchema)),
  affected_row_count: z.number(),
  last_insert_rowid: z.string().nullable(),
});

const errorSchema = z.object({ message: z.string() });

const pipelineResponseSchema = z.object({
  results: z.array(
    z.discriminatedUnion("type", [
      z.object({
        type: z.literal("ok"),
        response: z.discriminatedUnion("type", [
          z.object({ type: z.literal("execute"), result: stmtResultSchema }),
          z.object({
            type: z.literal("batch"),
            result: z.object({
              step_results: z.array(stmtResultSchema.nullable()),
              step_errors: z.array(errorSchema.nullable()),
            }),
          }),
          z.object({ type: z.literal("close") }),
        ]),
      }),
      z.object({ type: z.literal("error"), error: errorSchema }),
    ]),
  ),
});

export type StatementResult = z.infer<typeof stmtResultSchema>;
type PipelineResult = z.infer<typeof pipelineResponseSchema>["results"][number];
export type PipelineResponse = Extract<
  PipelineResult,
  { type: "ok" }
>["response"];

function encodeValue(value: Value) {
  if (value === null) return { type: "null" };
  if (typeof value === "string") return { type: "text", value };
  if (Number.isInteger(value)) return { type: "integer", value: String(value) };
  return { type: "float", value };
}

function decodeValue(value: z.infer<typeof valueSchema>): Value {
  switch (value.type) {
    case "null":
      return null;
    case "integer":
      return Number(value.value);
    case "float":
    case "text":
      return value.value;
    case "blob":
      return value.base64;
  }
}

export type Statement = { sql: string; args?: Value[] };
type EncodedStatement = {
  sql: string;
  args?: ReturnType<typeof encodeValue>[];
};
type Condition =
  | { type: "ok"; step: number }
  | { type: "not"; cond: Condition };
export type BatchStep = { condition?: Condition; stmt: EncodedStatement };
export type PipelineRequest =
  | { type: "execute"; stmt: EncodedStatement }
  | { type: "batch"; batch: { steps: BatchStep[] } };

export function encodeStatement({
  sql,
  args = [],
}: Statement): EncodedStatement {
  return { sql, args: args.map(encodeValue) };
}

export function decodeRows({ cols, rows }: StatementResult): Row[] {
  return rows.map((row) =>
    Object.fromEntries(
      row.map((value, index) => [
        cols[index]?.name ?? String(index),
        decodeValue(value),
      ]),
    ),
  );
}

type Responses<T extends readonly PipelineRequest[]> = {
  -readonly [K in keyof T]: PipelineResponse | Error;
};

/**
 * Sends the requests in one round trip over Turso's HTTP pipeline: each one's response, or
 * its error.
 */
export async function pipeline<const T extends readonly PipelineRequest[]>(
  url: string,
  token: string,
  requests: T,
): Promise<Responses<T>> {
  const base = url.replace(/^(libsql|turso):/, "https:").replace(/\/$/, "");
  const database = new URL(base).hostname.replace(/\..*/, "");
  const attributes: Attributes = {
    "db.system": "turso",
    "db.namespace": database,
  };
  const queries = requests.flatMap((request) =>
    request.type === "execute"
      ? [request.stmt.sql]
      : request.batch.steps.map(({ stmt }) => stmt.sql),
  );
  // Each distinct statement once: the cache handler batches a hundred of the same.
  attributes["db.query.text"] = [...new Set(queries)].join(";\n");
  const [first] = requests;
  const operation =
    requests.length === 1 && first?.type === "execute"
      ? verbOf(first.stmt.sql)
      : batchName(queries);
  attributes["db.operation.name"] = operation;
  if (queries.length > 1)
    attributes["db.operation.batch.size"] = queries.length;

  return inSpan(
    `${operation} ${database}`,
    { kind: SpanKind.CLIENT, attributes },
    async (span) => {
      // This span already says what the fetch span under it would.
      const responses = await untraced(() => send(base, token, requests));
      const failed = responses.find((response) => response instanceof Error);
      if (failed) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: failed.message });
      }
      return responses;
    },
  );
}

const TRANSACTION = new Set(["BEGIN", "COMMIT", "ROLLBACK", "END"]);

const verbOf = (sql: string) =>
  /^\s*([a-z]+)/i.exec(sql)?.[1]?.toUpperCase() ?? "QUERY";

// As OpenTelemetry names a batch: by the verb its statements share, if they do.
function batchName(queries: readonly string[]): string {
  const verbs = new Set(
    queries.map(verbOf).filter((verb) => !TRANSACTION.has(verb)),
  );
  const [verb] = verbs;
  return verbs.size === 1 ? `BATCH ${verb}` : "BATCH";
}

async function send<const T extends readonly PipelineRequest[]>(
  base: string,
  token: string,
  requests: T,
): Promise<Responses<T>> {
  const response = await fetch(`${base}/v2/pipeline`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ requests: [...requests, { type: "close" }] }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(
      `Turso API error: ${response.status} ${response.statusText}`,
    );
  }
  const { results } = pipelineResponseSchema.parse(await response.json());
  return requests.map((_, index) => {
    const result = results[index];
    if (result?.type === "ok") return result.response;
    return new Error(
      `Turso query error: ${result?.error.message ?? "no result"}`,
    );
  }) as Responses<T>;
}
