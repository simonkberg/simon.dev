// @vitest-environment node

import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, beforeEach, expect, it } from "vitest";

import { inBackgroundSpan, inSpan, untraced } from "./tracing";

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
