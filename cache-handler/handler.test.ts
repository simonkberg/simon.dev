// @vitest-environment node

import { AsyncLocalStorage } from "node:async_hooks";

import type { CacheEntry } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createSqliteExecute } from "@/mocks/sqlite";

import { createCacheHandler, type Store } from "./handler.ts";
import { type Execute, sqlStore } from "./turso.ts";

const NOW = 1_000_000_000;

let sqlite: Execute;
let execute: Execute;
let store: Store;

beforeEach(() => {
  // setImmediate stays real: the store sends its writes on it.
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  sqlite = createSqliteExecute();
  execute = vi.fn(sqlite);
  store = sqlStore((statements) => execute(statements));
});

// A replica of its own, sharing the store.
const replica = (memoryBytes?: number) =>
  createCacheHandler(store, memoryBytes);

function failing(prefix: string): void {
  vi.mocked(execute).mockImplementation(async (statements) => {
    if (statements.some(({ sql }) => sql.trimStart().startsWith(prefix))) {
      throw new Error("boom");
    }
    return sqlite(statements);
  });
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
    await cache.set("k", entry("hello"));
    vi.advanceTimersByTime(900_000);

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
  });

  it("serves a stored entry from memory, a fresh stream each time", async () => {
    const cache = replica();
    await cache.set("k", entry("hello"));
    vi.mocked(execute).mockClear();

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(execute).not.toHaveBeenCalled();
  });

  it("keeps an entry that never expires", async () => {
    await replica().set("k", entry("hello", { expire: Infinity }));

    expect(await replica().get("k", [])).toMatchObject({ expire: Infinity });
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
    vi.mocked(execute).mockImplementation(async (statements) => {
      stores.push(request.getStore());
      return sqlite(statements);
    });

    await request.run("request", async () => {
      await writer.set("k", entry("hello"));
      await reader.get("k", []);
    });

    expect(stores.length).toBeGreaterThan(0);
    expect(new Set(stores)).toEqual(new Set([undefined]));
  });

  it("misses when the store fails to read", async () => {
    failing("SELECT");

    expect(await replica().get("k", [])).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(
      "Failed to read cache entry k: Error: boom",
    );
  });

  it("skips the store for a while after it fails to read", async () => {
    const cache = replica();
    failing("SELECT");
    await cache.get("a", []);
    vi.mocked(execute).mockClear();

    await cache.get("b", []);
    expect(execute).not.toHaveBeenCalled();

    vi.advanceTimersByTime(30_000);
    await cache.get("b", []);
    expect(execute).toHaveBeenCalled();
  });

  it("skips the store for a while after it fails to write", async () => {
    const cache = replica();
    failing("INSERT");
    await cache.set("a", entry("hello"));
    vi.mocked(execute).mockClear();

    await cache.set("b", entry("hello"));
    await cache.get("c", []);
    expect(execute).not.toHaveBeenCalled();
  });

  it("serves its stale entry when the store fails to read", async () => {
    const cache = replica();
    await cache.set("k", entry("hello"));
    vi.advanceTimersByTime(900_000);
    failing("SELECT");

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
  });

  it("keeps an entry in memory when the store fails to write it", async () => {
    failing("INSERT");
    const cache = replica();

    await cache.set("k", entry("hello"));

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(console.warn).toHaveBeenCalledWith(
      "Failed to write cache entry k: Error: boom",
    );
  });

  it("doesn't store an entry whose render failed", async () => {
    const cache = replica();

    await cache.set("k", Promise.reject(new Error("render")));

    expect(await cache.get("k", [])).toBeUndefined();
    expect(await replica().get("k", [])).toBeUndefined();
    expect(console.warn).toHaveBeenCalledWith(
      "Didn't cache entry k, which failed to render",
      expect.any(Error),
    );
  });

  it("keeps an entry over a megabyte in base64 to memory", async () => {
    const cache = replica();

    await cache.set("k", entry("x".repeat(786_433)));

    expect(await cache.get("k", [])).toBeDefined();
    expect(await replica().get("k", [])).toBeUndefined();
  });

  it("drops the least recently used entries past its memory budget", async () => {
    const cache = createCacheHandler(undefined, 8);
    await cache.set("a", entry("aaaa"));
    await cache.set("b", entry("bbbb"));
    await read(cache, "a");

    await cache.set("c", entry("cccc"));

    expect(await read(cache, "a")).toBeDefined();
    expect(await read(cache, "b")).toBeUndefined();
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
    vi.mocked(execute).mockImplementation(async (statements) => {
      if (statements.some(({ sql }) => sql.trimStart().startsWith("INSERT"))) {
        await written;
      }
      return sqlite(statements);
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
    vi.mocked(execute).mockClear();

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(execute).not.toHaveBeenCalled();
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
      expect(await cache.get("k", [])).toBeUndefined();
    });

    it("misses an entry whose tag expired", async () => {
      const cache = replica();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await cache.updateTags(["a"]);

      expect(await cache.get("k", [])).toBeUndefined();
      expect(await cache.getExpiration(["a", "b"])).toBe(NOW + 1000);
      await cache.refreshTags();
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
