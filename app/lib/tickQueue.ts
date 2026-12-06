// Imports only tracing.ts: the cache handler, loaded outside the app's bundle, queues with it too.
import { type Context, context } from "@opentelemetry/api";

import { sharedContext } from "./tracing.ts";

interface Queued<T, R> {
  item: T;
  bytes: number;
  done: PromiseWithResolvers<R>;
  caller: Context;
}

export interface TickQueue<T, R> {
  /** Sends one batch in one round trip, returning each item's result or error in order. */
  send: (items: T[]) => Promise<Array<R | Error>>;
  maxItems: number;
  maxBytes?: number;
  /** Sends a tick's batches one after another, after the tick before's; otherwise all at once. */
  serial?: boolean;
}

function batches<T, R>(
  queued: Queued<T, R>[],
  maxItems: number,
  maxBytes: number,
): Queued<T, R>[][] {
  const result: Queued<T, R>[][] = [];
  let batch: Queued<T, R>[] = [];
  let bytes = 0;
  for (const entry of queued) {
    if (
      batch.length === maxItems ||
      (batch.length > 0 && bytes + entry.bytes > maxBytes)
    ) {
      result.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(entry);
    bytes += entry.bytes;
  }
  result.push(batch);
  return result;
}

/**
 * Collects what callers ask for in one turn of the event loop and sends it in batches, each
 * caller getting its own result or error. A batch runs in its first traced caller's context.
 */
export function tickQueue<T, R>({
  send,
  maxItems,
  maxBytes = Infinity,
  serial = false,
}: TickQueue<T, R>): (item: T, bytes?: number) => Promise<R> {
  let queued: Queued<T, R>[] = [];
  let flushing = Promise.resolve();

  const sendBatch = async (batch: Queued<T, R>[]) => {
    try {
      const shared = sharedContext(batch.map(({ caller }) => caller));
      const results = await context.with(shared, () =>
        send(batch.map(({ item }) => item)),
      );
      for (const [index, { done }] of batch.entries()) {
        const result = results[index];
        if (result === undefined) done.reject(new Error("No result returned"));
        else if (result instanceof Error) done.reject(result);
        else done.resolve(result);
      }
    } catch (err) {
      // A failed round trip fails everything that shared it, not just one.
      for (const { done } of batch) done.reject(err);
    }
  };

  const flush = async () => {
    const tick = batches(queued, maxItems, maxBytes);
    queued = [];
    if (!serial) {
      await Promise.all(tick.map(sendBatch));
      return;
    }
    for (const batch of tick) await sendBatch(batch);
  };

  return (item, bytes = 0) => {
    if (queued.length === 0) {
      setImmediate(() => {
        if (serial) flushing = flushing.then(flush);
        else void flush();
      });
    }
    const done = Promise.withResolvers<R>();
    queued.push({ item, bytes, done, caller: context.active() });
    return done.promise;
  };
}
