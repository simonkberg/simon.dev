// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "bun:test";
import { AsyncLocalStorage } from "node:async_hooks";

import type { CacheEntry } from "next/cache";

import { resetPostgres, spiedClient } from "@/mocks/postgres";

import { log } from "../app/lib/log.ts";
import { createCacheHandler, mergeTags, type Store } from "./handler.ts";
import { postgresStore } from "./postgres.ts";

const NOW = 1_000_000_000;

let client: ReturnType<typeof spiedClient>;
let store: Store;

beforeEach(async () => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  client = spiedClient(await resetPostgres());
  store = postgresStore(client);
  await store.readTags(0);
  clearCalls();
});

function clearCalls(): void {
  client.query.mockClear();
  client.transaction.mockClear();
}

// A replica of its own, sharing the store.
const replica = () => createCacheHandler(store);

// One whose store can tell it that tags changed.
function watchingReplica() {
  const cache = replica();
  const [, changed] = client.listen.mock.lastCall!;
  return { cache, changed: () => changed("") };
}

// Tag writes go out in the background, after updateTags returns.
async function tagsWritten(): Promise<void> {
  await new Promise((resolve) => setImmediate(resolve));
  await Promise.allSettled(
    client.transaction.mock.results.map(({ value }) => value),
  );
  await new Promise((resolve) => setImmediate(resolve));
}

function entry(
  text: string,
  options: Partial<Omit<CacheEntry, "value">> = {},
): Promise<CacheEntry> {
  return Promise.resolve({
    value: new Response(text).body!,
    tags: [],
    stale: 300,
    timestamp: Date.now(),
    expire: 3600,
    revalidate: 900,
    ...options,
  });
}

async function read(
  cache: ReturnType<typeof createCacheHandler>,
  key: string,
): Promise<{ text: string; revalidate: number } | undefined> {
  const found = await cache.get(key, []);
  if (!found) return undefined;
  return {
    text: await new Response(found.value).text(),
    revalidate: found.revalidate,
  };
}

describe("createCacheHandler", () => {
  it("serves an entry another replica stored", async () => {
    await replica().set("k", entry("hello", { tags: ["a"] }));

    const other = replica();

    expect(await other.get("k", [])).toMatchObject({
      tags: ["a"],
      stale: 300,
      timestamp: NOW,
      expire: 3600,
      revalidate: 900,
    });
    expect(await read(other, "k")).toEqual({ text: "hello", revalidate: 900 });
  });

  it("caches in memory alone without a store", async () => {
    const cache = createCacheHandler();
    await cache.set("k", entry("hello", { tags: ["a"] }));
    vi.advanceTimersByTime(900_000);
    expect(await read(cache, "k")).toMatchObject({ text: "hello" });

    await cache.updateTags(["a"]);
    await cache.refreshTags();
    expect(await cache.get("k", [])).toBeUndefined();
  });

  it("serves a stored entry from memory, a fresh stream each time", async () => {
    const cache = replica();
    await cache.set("k", entry("hello"));
    clearCalls();

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("misses an entry past its expiry", async () => {
    await replica().set("k", entry("hello", { expire: 60 }));
    vi.advanceTimersByTime(60_000);

    expect(await replica().get("k", [])).toBeUndefined();
  });

  it("drops an entry from memory once it expires", async () => {
    const cache = replica();
    await cache.set("k", entry("hello", { revalidate: 60, expire: 120 }));
    vi.advanceTimersByTime(120_000);

    expect(await cache.get("k", [])).toBeUndefined();
  });

  it("calls the store outside the request it serves", async () => {
    const request = new AsyncLocalStorage<string>();
    const writer = replica();
    const reader = replica();
    const stores: Array<string | undefined> = [];
    const run = client.query.getMockImplementation()!;
    client.query.mockImplementation(async (statement) => {
      stores.push(request.getStore());
      return run(statement);
    });

    await request.run("request", async () => {
      await writer.set("k", entry("hello"));
      await reader.get("k", []);
    });

    expect(stores.length).toBeGreaterThan(0);
    expect(new Set(stores)).toEqual(new Set([undefined]));
  });

  it("shares one store read between concurrent lookups of a key", async () => {
    await replica().set("k", entry("hello"));
    const cache = replica();
    clearCalls();

    await Promise.all([cache.get("k", []), cache.get("k", [])]);

    expect(client.query).toHaveBeenCalledOnce();
  });

  it("misses when the store fails to read", async () => {
    client.fail("SELECT");

    expect(await replica().get("k", [])).toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(
      { err: new Error("boom"), key: "k" },
      "Failed to read cache entry",
    );
  });

  it("skips the store for a while after it fails to read", async () => {
    const cache = replica();
    client.fail("SELECT");
    await cache.get("a", []);
    clearCalls();

    await cache.get("b", []);
    expect(client.query).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30_000);
    await cache.get("b", []);
    expect(client.query).toHaveBeenCalled();
  });

  it("skips the store for a while after it fails to write", async () => {
    const cache = replica();
    client.fail("INSERT");
    await cache.set("a", entry("hello"));
    clearCalls();

    await cache.set("b", entry("hello"));
    await cache.get("c", []);
    expect(client.query).not.toHaveBeenCalled();
  });

  it("serves its stale entry when the store fails to read", async () => {
    const cache = replica();
    await cache.set("k", entry("hello"));
    vi.advanceTimersByTime(900_000);
    client.fail("SELECT");

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
  });

  it("keeps an entry in memory when the store fails to write it", async () => {
    client.fail("INSERT");
    const cache = replica();

    await cache.set("k", entry("hello"));

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(log.warn).toHaveBeenCalledWith(
      { err: new Error("boom"), key: "k" },
      "Failed to write cache entry",
    );
  });

  it("doesn't store an entry whose render failed", async () => {
    const cache = replica();

    await cache.set("k", Promise.reject(new Error("render")));

    expect(await cache.get("k", [])).toBeUndefined();
    expect(await replica().get("k", [])).toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(
      { err: new Error("render"), key: "k" },
      "Didn't cache an entry that failed to render",
    );
  });

  it("keeps an entry over a megabyte to memory", async () => {
    const cache = replica();

    await cache.set("k", entry("x".repeat(1024 * 1024 + 1)));

    expect(await cache.get("k", [])).toBeDefined();
    expect(await replica().get("k", [])).toBeUndefined();
  });

  it("keeps the render that finishes last", async () => {
    const cache = replica();
    const { promise, resolve } = Promise.withResolvers<CacheEntry>();
    const slow = cache.set("k", promise);
    const fast = cache.set("k", entry("fast"));

    await fast;
    resolve(await entry("slow"));
    await slow;

    expect(await read(cache, "k")).toMatchObject({ text: "slow" });
  });

  it("keeps a newer render over an older one that finishes last", async () => {
    const cache = replica();
    const { promise, resolve } = Promise.withResolvers<CacheEntry>();
    const older = cache.set("k", promise);
    await cache.set("k", entry("new"));

    resolve(await entry("old", { timestamp: NOW - 1000 }));
    await older;

    expect(await read(cache, "k")).toMatchObject({ text: "new" });
  });

  it("waits for an entry being stored", async () => {
    const cache = replica();
    const { promise, resolve } = Promise.withResolvers<CacheEntry>();
    const storing = cache.set("k", promise);

    const reading = read(cache, "k");
    resolve(await entry("hello"));
    await storing;

    expect(await reading).toMatchObject({ text: "hello" });
  });

  it("serves an entry from memory while the store is still writing it", async () => {
    const { promise: written, resolve: finish } = Promise.withResolvers<void>();
    const run = client.query.getMockImplementation()!;
    client.query.mockImplementation(async (statement) => {
      if (statement.sql.startsWith("INSERT")) await written;
      return run(statement);
    });
    const cache = replica();

    const storing = cache.set("k", entry("hello"));

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    finish();
    await storing;
  });

  it("keeps a short-lived entry to memory", async () => {
    const cache = replica();

    await cache.set("k", entry("hello", { revalidate: 60 }));

    expect(await cache.get("k", [])).toBeDefined();
    expect(await replica().get("k", [])).toBeUndefined();
  });

  it("doesn't read the store for a stale entry it keeps to memory", async () => {
    const cache = replica();
    await cache.set("k", entry("hello", { revalidate: 60 }));
    vi.advanceTimersByTime(60_000);
    clearCalls();

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(client.query).not.toHaveBeenCalled();
  });

  it("keeps a newer row over an older render", async () => {
    await replica().set("k", entry("new"));
    await replica().set("k", entry("old", { timestamp: NOW - 1000 }));

    expect(await read(replica(), "k")).toMatchObject({ text: "new" });
  });

  it("takes another replica's renewal once its own entry is stale", async () => {
    const cache = replica();
    await cache.set("k", entry("old"));
    vi.advanceTimersByTime(900_000);
    await replica().set("k", entry("new"));

    expect(await read(cache, "k")).toMatchObject({ text: "new" });
  });

  describe("tags", () => {
    it("ignores tags updated before the entry", async () => {
      const cache = replica();
      await cache.updateTags(["a"]);
      vi.advanceTimersByTime(1000);
      await cache.set("k", entry("hello", { tags: ["a", "b"] }));

      expect(await read(cache, "k")).toEqual({
        text: "hello",
        revalidate: 900,
      });
    });

    it("expires a tag that went stale without an expiry", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await cache.updateTags(["a"], {});
      expect(await read(cache, "k")).toEqual({ text: "hello", revalidate: -1 });

      await cache.updateTags(["a"]);
      await cache.refreshTags();
      expect(await cache.get("k", [])).toBeUndefined();
      expect(await cache.getExpiration(["a", "b"])).toBe(NOW + 1000);
    });

    it("learns another replica's tag updates when it refreshes", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await replica().updateTags(["a"]);
      await tagsWritten();
      await cache.refreshTags();

      expect(await cache.get("k", [])).toBeUndefined();
    });

    it("refreshes in the background, at most every 30 seconds, once it has read the tags", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      await cache.refreshTags();
      vi.advanceTimersByTime(30_000);
      await replica().updateTags(["a"]);
      await tagsWritten();
      clearCalls();

      await Promise.all([cache.refreshTags(), cache.refreshTags()]);
      expect(await read(cache, "k")).toMatchObject({ text: "hello" });

      await vi.waitFor(async () => {
        expect(await cache.get("k", [])).toBeUndefined();
      });
      await cache.refreshTags();
      expect(client.query).toHaveBeenCalledOnce();
    });

    it("reads tags as soon as the store says they changed", async () => {
      const { cache, changed } = watchingReplica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      await cache.refreshTags();
      vi.advanceTimersByTime(1000);
      await replica().updateTags(["a"]);
      await tagsWritten();

      changed();

      await vi.waitFor(async () => {
        expect(await cache.get("k", [])).toBeUndefined();
      });
    });

    it("reads tags again after a change heard during a read", async () => {
      const { changed } = watchingReplica();

      changed();
      changed();

      await vi.waitFor(() => expect(client.query).toHaveBeenCalledTimes(2));
    });

    it("reads tags at once when the store says they changed, though reads back off", async () => {
      const { cache, changed } = watchingReplica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);
      client.fail("SELECT tag");
      await cache.refreshTags();
      client.fail(undefined);
      await replica().updateTags(["a"]);
      await tagsWritten();

      changed();

      await vi.waitFor(async () => {
        expect(await cache.get("k", [])).toBeUndefined();
      });
    });

    it("reads tags again after a change heard during a read that fails", async () => {
      const { cache, changed } = watchingReplica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);
      await replica().updateTags(["a"]);
      await tagsWritten();
      client.query.mockRejectedValueOnce(new Error("boom"));

      changed();
      changed();

      await vi.waitFor(async () => {
        expect(await cache.get("k", [])).toBeUndefined();
      });
    });

    it("keeps reading entries while tags back off", async () => {
      await replica().set("k", entry("hello"));
      const cache = replica();
      client.fail("SELECT tag");
      await cache.refreshTags();

      expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    });

    it("keeps reading tags while its tag writes back off", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);
      client.fail("INSERT INTO cache_tags");
      await cache.updateTags(["b"]);
      await tagsWritten();
      client.fail(undefined);
      await replica().updateTags(["a"]);
      await tagsWritten();

      await cache.refreshTags();

      expect(await cache.get("k", [])).toBeUndefined();
    });

    it("keeps tags to itself when the store fails to write them", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);
      client.fail("INSERT INTO cache_tags");

      await cache.updateTags(["a"]);
      await tagsWritten();

      expect(await cache.get("k", [])).toBeUndefined();
      expect(log.warn).toHaveBeenCalledWith(
        { err: new Error("boom"), tags: ["a"] },
        "Failed to write cache tags",
      );
    });

    it("keeps an update it failed to store over an older one it reads later", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);
      await replica().updateTags(["a"], { expire: 60 });
      await tagsWritten();
      vi.advanceTimersByTime(1000);
      client.fail("INSERT INTO cache_tags");
      await cache.updateTags(["a"]);
      await tagsWritten();

      vi.advanceTimersByTime(30_000);
      await cache.refreshTags();

      expect(await cache.get("k", [])).toBeUndefined();
    });

    it("sends an update the store failed to take once it backs off no more", async () => {
      const cache = replica();
      client.fail("INSERT INTO cache_tags");
      await cache.updateTags(["a"]);
      await tagsWritten();
      client.fail(undefined);

      vi.advanceTimersByTime(30_000);
      await cache.refreshTags();
      await tagsWritten();

      const other = replica();
      await other.set(
        "k",
        entry("hello", { tags: ["a"], timestamp: NOW - 1000 }),
      );
      await other.refreshTags();
      expect(await other.get("k", [])).toBeUndefined();
    });

    it("waits on tags until a first read lands", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);
      await replica().updateTags(["a"]);
      await tagsWritten();
      client.fail("SELECT tag");
      await cache.refreshTags();
      client.fail(undefined);

      vi.advanceTimersByTime(30_000);
      await cache.refreshTags();

      expect(await cache.get("k", [])).toBeUndefined();
    });

    it("serves an entry whose tag went stale for revalidation", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await cache.updateTags(["a"], { expire: 60 });

      expect(await read(cache, "k")).toEqual({ text: "hello", revalidate: -1 });
      expect(await cache.getExpiration(["a"])).toBe(NOW + 61_000);
    });
  });
});

describe("mergeTags", () => {
  it.each([
    [
      "the later expiry update",
      { expired: 4, expiredAt: 6 },
      { expired: 4, expiredAt: 6 },
    ],
    [
      "the sooner expiry on a tie",
      { expired: 4, expiredAt: 1 },
      { expired: 4, expiredAt: 1 },
    ],
    [
      "the later update's expiry over an earlier, longer one",
      { expired: 20, expiredAt: 0 },
      { expired: 10, expiredAt: 1 },
    ],
  ])("keeps the latest stale and %s", (_, update, expected) => {
    const state = { stale: 5, expired: 10, expiredAt: 1 };

    expect(mergeTags(state, { stale: 3, ...update })).toEqual({
      stale: 5,
      ...expected,
    });
    expect(mergeTags({ stale: 3, ...update }, state)).toEqual({
      stale: 5,
      ...expected,
    });
  });
});
