// No app imports: the Turso pipeline, which the cache handler loads outside the app's bundle, uses it.
import {
  context,
  type Span,
  type SpanOptions,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { suppressTracing } from "@opentelemetry/core";

const tracer = trace.getTracer("simon.dev");

/** Runs `run` in a span that ends with it, marked as an error if it throws. */
export function inSpan<T>(
  name: string,
  options: SpanOptions,
  run: (span: Span) => Promise<T>,
): Promise<T> {
  return tracer.startActiveSpan(name, options, async (span) => {
    try {
      return await run(span);
    } catch (err) {
      span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
      throw err;
    } finally {
      span.end();
    }
  });
}

// A timer inherits the context it was set in, so without `root` a poll would join the request that started it.
/** Runs work no request asked for as a trace of its own, grouping the calls it makes. */
export function inBackgroundSpan<T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  return inSpan(name, { root: true }, run);
}

/** Runs work too frequent to be worth a trace, such as a poll each second, recording none of it. */
export function untraced<T>(run: () => Promise<T>): Promise<T> {
  return context.with(suppressTracing(context.active()), run);
}
