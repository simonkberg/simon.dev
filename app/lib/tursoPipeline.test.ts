// @vitest-environment node

import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { http, HttpResponse } from "msw";
import { afterEach, beforeEach, expect, it } from "vitest";

import { server } from "@/mocks/node";

import { encodeStatement, pipeline } from "./tursoPipeline";

const DATABASE_URL = "libsql://simon-dev-simonkberg.turso.io";
const PIPELINE = "https://simon-dev-simonkberg.turso.io/v2/pipeline";

const exporter = new InMemorySpanExporter();

beforeEach(() => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    }),
  );
});

afterEach(() => {
  trace.disable();
  exporter.reset();
});

it("names a single statement's span after its operation", async () => {
  server.use(
    http.post(PIPELINE, () =>
      HttpResponse.json({
        results: [
          { type: "ok", response: { type: "close" } },
          { type: "ok", response: { type: "close" } },
        ],
      }),
    ),
  );
  const stmt = encodeStatement({ sql: " select 1" });
  await pipeline(DATABASE_URL, "token", [{ type: "execute", stmt }]);

  const [span] = exporter.getFinishedSpans();
  expect(span?.name).toBe("SELECT simon-dev-simonkberg");
  expect(span?.kind).toBe(SpanKind.CLIENT);
  expect(span?.attributes).toEqual({
    "db.system": "turso",
    "db.namespace": "simon-dev-simonkberg",
    "db.operation.name": "SELECT",
    "db.query.text": " select 1",
  });
});

it("names a batch's span BATCH and marks a failed request", async () => {
  server.use(
    http.post(PIPELINE, () => new HttpResponse(null, { status: 500 })),
  );
  const steps = [{ stmt: encodeStatement({ sql: "SELECT 1" }) }];

  await expect(
    pipeline(DATABASE_URL, "token", [{ type: "batch", batch: { steps } }]),
  ).rejects.toThrow("Turso API error: 500");

  const [span] = exporter.getFinishedSpans();
  expect(span?.name).toBe("BATCH simon-dev-simonkberg");
  expect(span?.attributes["db.query.text"]).toBeUndefined();
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
});

it("marks a span whose statement failed", async () => {
  server.use(
    http.post(PIPELINE, () =>
      HttpResponse.json({
        results: [
          { type: "error", error: { message: "no such table" } },
          { type: "ok", response: { type: "close" } },
        ],
      }),
    ),
  );
  const stmt = encodeStatement({ sql: "SELECT * FROM missing" });

  await pipeline(DATABASE_URL, "token", [{ type: "execute", stmt }]);

  const [span] = exporter.getFinishedSpans();
  expect(span?.status.code).toBe(SpanStatusCode.ERROR);
  expect(span?.events[0]?.attributes?.["exception.message"]).toBe(
    "Turso query error: no such table",
  );
});
