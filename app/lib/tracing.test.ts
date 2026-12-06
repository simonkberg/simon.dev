// @vitest-environment node

import { context, ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { suppressTracing } from "@opentelemetry/core";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeEach, expect, it } from "vitest";

import { inBackgroundSpan, inSpan, sharedContext, untraced } from "./tracing";

const exporter = new InMemorySpanExporter();

beforeEach(() => {
  context.setGlobalContextManager(new AsyncLocalStorageContextManager());
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    }),
  );
});

afterEach(() => {
  trace.disable();
  context.disable();
  exporter.reset();
});

it("starts a trace of its own inside another span", async () => {
  await inSpan("request", {}, () =>
    inBackgroundSpan("poll", () => inSpan("query", {}, async () => {})),
  );

  const [query, poll, request] = exporter.getFinishedSpans();
  expect(query?.parentSpanContext?.spanId).toBe(poll?.spanContext().spanId);
  expect(poll?.parentSpanContext).toBeUndefined();
  expect(poll?.spanContext().traceId).not.toBe(request?.spanContext().traceId);
});

it("records nothing for untraced work, even inside another span", async () => {
  await inSpan("request", {}, () =>
    untraced(() => inSpan("query", {}, async () => {})),
  );

  expect(exporter.getFinishedSpans().map(({ name }) => name)).toEqual([
    "request",
  ]);
});

it("shares the first traced caller's context", () => {
  const suppressed = suppressTracing(ROOT_CONTEXT);
  const traced = trace.setSpan(
    ROOT_CONTEXT,
    trace.wrapSpanContext({
      traceId: "1".repeat(32),
      spanId: "1".repeat(16),
      traceFlags: 1,
    }),
  );

  expect(sharedContext([suppressed, ROOT_CONTEXT, traced])).toBe(traced);
  expect(sharedContext([suppressed, ROOT_CONTEXT])).toBe(ROOT_CONTEXT);
  expect(sharedContext([suppressed])).toBe(suppressed);
  expect(sharedContext([])).toBe(ROOT_CONTEXT);
});
