// @vitest-environment node

import { context, ROOT_CONTEXT, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { afterEach, describe, expect, it, vi } from "vitest";

import { tickQueue } from "./tickQueue";

describe("tickQueue", () => {
  it("sends one tick's items together, each with its own result or error", async () => {
    const send = vi.fn(async () => ["a!", new Error("no b")]);
    const enqueue = tickQueue({ send, maxItems: 10 });

    const results = await Promise.allSettled([enqueue("a"), enqueue("b")]);

    expect(send).toHaveBeenCalledExactlyOnceWith(["a", "b"]);
    expect(results).toEqual([
      { status: "fulfilled", value: "a!" },
      { status: "rejected", reason: new Error("no b") },
    ]);
  });

  it("rejects an item the response has no result for", async () => {
    const enqueue = tickQueue({ send: async () => [], maxItems: 10 });

    await expect(enqueue("a")).rejects.toThrow("No result returned");
  });

  it("fails every item of a batch whose send fails", async () => {
    const enqueue = tickQueue({
      send: () => Promise.reject(new Error("down")),
      maxItems: 10,
    });

    const results = await Promise.allSettled([enqueue("a"), enqueue("b")]);

    expect(results).toEqual([
      { status: "rejected", reason: new Error("down") },
      { status: "rejected", reason: new Error("down") },
    ]);
  });

  it("splits a tick past its item or byte budget", async () => {
    const send = vi.fn(async (items: string[]) => items);
    const enqueue = tickQueue({ send, maxItems: 2, maxBytes: 10 });

    await Promise.all([
      enqueue("a", 4),
      enqueue("b", 4),
      enqueue("c", 4),
      enqueue("d", 8),
      enqueue("e", 20),
    ]);

    expect(send.mock.calls).toEqual([[["a", "b"]], [["c"]], [["d"]], [["e"]]]);
  });

  it("sends serial batches one at a time, after the tick before's", async () => {
    const first = Promise.withResolvers<void>();
    const send = vi.fn(async (items: string[]) => {
      if (items[0] === "a") await first.promise;
      return items;
    });
    const enqueue = tickQueue({ send, maxItems: 1, serial: true });

    const tick = Promise.all([enqueue("a"), enqueue("b")]);
    await vi.waitFor(() => expect(send).toHaveBeenCalledOnce());
    const next = enqueue("c");
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(send).toHaveBeenCalledOnce();

    first.resolve();
    await Promise.all([tick, next]);
    expect(send.mock.calls).toEqual([[["a"]], [["b"]], [["c"]]]);
  });

  describe("with a context manager", () => {
    afterEach(() => {
      context.disable();
    });

    it("sends in its caller's context", async () => {
      context.setGlobalContextManager(new AsyncLocalStorageContextManager());
      const traced = trace.setSpan(
        ROOT_CONTEXT,
        trace.wrapSpanContext({
          traceId: "1".repeat(32),
          spanId: "1".repeat(16),
          traceFlags: 1,
        }),
      );
      let active: unknown;
      const enqueue = tickQueue({
        send: async (items: string[]) => {
          active = context.active();
          return items;
        },
        maxItems: 10,
      });

      await context.with(traced, () => enqueue("request"));

      expect(active).toBe(traced);
    });
  });
});
