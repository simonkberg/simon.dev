// @vitest-environment node

import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { expect, it } from "vitest";

import { redactSecrets } from "./redactSecrets";

it("redacts Last.fm's API key from a fetch span's name and URL", () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [redactSecrets, new SimpleSpanProcessor(exporter)],
  });
  const url =
    "https://ws.audioscrobbler.com/2.0/?method=x&api_key=secret&format=json";

  provider
    .getTracer("test")
    .startSpan(`fetch GET ${url}`, { attributes: { "http.url": url } })
    .end();
  provider.getTracer("test").startSpan("render").end();

  const redacted =
    "https://ws.audioscrobbler.com/2.0/?method=x&api_key=REDACTED&format=json";
  const [span, render] = exporter.getFinishedSpans();
  expect(span?.name).toBe(`fetch GET ${redacted}`);
  expect(span?.attributes["http.url"]).toBe(redacted);
  expect(render?.attributes).toEqual({});
});
