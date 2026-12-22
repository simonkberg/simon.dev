// @vitest-environment node

import { expect, it } from "bun:test";

import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";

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
  provider
    .getTracer("test")
    .startSpan("fetch GET", {
      attributes: { "http.url": "https://discord.com/" },
    })
    .end();

  const redacted =
    "https://ws.audioscrobbler.com/2.0/?method=x&api_key=REDACTED&format=json";
  const [span, render, keyless] = exporter.getFinishedSpans();
  expect(span?.name).toBe(`fetch GET ${redacted}`);
  expect(span?.attributes["http.url"]).toBe(redacted);
  expect(render?.attributes).toEqual({});
  expect(keyless?.attributes["http.url"]).toBe("https://discord.com/");
});
