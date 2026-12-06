// No app imports: the cache handler, loaded outside the app's bundle, uses it.
import {
  context,
  type Context,
  ROOT_CONTEXT,
  type Span,
  type SpanOptions,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";
import { isTracingSuppressed, suppressTracing } from "@opentelemetry/core";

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

/** Runs work no request asked for as a trace of its own: a timer would otherwise join the request that set it. */
export function inBackgroundSpan<T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  return inSpan(name, { root: true }, run);
}

/** Runs a "use cache" fill as a trace of its own: Next fills it without the request's context, so its queries would each be one. */
export function inCacheFill<T>(
  name: string,
  run: () => Promise<T>,
): Promise<T> {
  return inBackgroundSpan(`use cache ${name}`, run);
}

/** Runs work too frequent to be worth a trace, such as a poll each second, recording none of it. */
export function untraced<T>(run: () => Promise<T>): Promise<T> {
  return context.with(suppressTracing(context.active()), run);
}

/**
 * Where work shared by several callers runs: the first traced one's in a span, so neither an untraced caller
 * nor one outside any span (a bare cache fill) takes it out of a span's trace.
 */
export function sharedContext(callers: Context[]): Context {
  const traced = callers.filter((caller) => !isTracingSuppressed(caller));
  return (
    traced.find((caller) => trace.getSpan(caller)) ??
    traced[0] ??
    callers[0] ??
    ROOT_CONTEXT
  );
}
