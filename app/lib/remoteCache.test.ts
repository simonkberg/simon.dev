// @vitest-environment node

import { AsyncLocalStorage } from "node:async_hooks";

import type { CacheEntry } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { log } from "@/lib/log";
import { query } from "@/lib/turso";
import { failQuery, selectRows, sqliteBeforeEach } from "@/mocks/sqlite";

import remoteCache from "../../cache-handler.mjs";
import { getGlobal } from "./global";
import { MIGRATIONS } from "./migrations";
import {
  REMOTE_CACHE_KEY,
  createRemoteCache,
  pruneRemoteCache,
  startRemoteCache,
} from "./remoteCache";

vi.mock(import("@/lib/turso"), async () =>
  (await import("@/mocks/sqlite")).mockTurso(),
);

const sqlite = sqliteBeforeEach(query, MIGRATIONS);

const NOW = 1_000_000_000;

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
  cache: ReturnType<typeof createRemoteCache>,
  key: string,
): Promise<{ text: string; revalidate: number } | undefined> {
  const found = await cache.get(key, []);
  if (!found) return undefined;
  return {
    text: await new Response(found.value).text(),
    revalidate: found.revalidate,
  };
}

describe("createRemoteCache", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW });
  });

  it("serves an entry another replica stored", async () => {
    await createRemoteCache().set("k", entry("hello", { tags: ["a"] }));

    const other = createRemoteCache();

    expect(await other.get("k", [])).toMatchObject({
      tags: ["a"],
      stale: 300,
      timestamp: NOW,
      expire: 3600,
      revalidate: 900,
    });
    expect(await read(other, "k")).toEqual({ text: "hello", revalidate: 900 });
  });

  it("serves a stored entry from memory, a fresh stream each time", async () => {
    const cache = createRemoteCache();
    await cache.set("k", entry("hello"));
    vi.mocked(query).mockClear();

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(query).not.toHaveBeenCalled();
  });

  it("keeps an entry that never expires", async () => {
    await createRemoteCache().set("k", entry("hello", { expire: Infinity }));

    expect(await createRemoteCache().get("k", [])).toMatchObject({
      expire: Infinity,
    });
  });

  it("misses an entry past its expiry", async () => {
    await createRemoteCache().set("k", entry("hello", { expire: 60 }));
    vi.advanceTimersByTime(60_000);

    expect(await createRemoteCache().get("k", [])).toBeUndefined();
  });

  it("drops an entry from memory once it expires", async () => {
    const cache = createRemoteCache();
    await cache.set("k", entry("hello", { revalidate: 60, expire: 120 }));
    vi.advanceTimersByTime(120_000);

    expect(await cache.get("k", [])).toBeUndefined();
  });

  it("calls Turso outside the request it serves", async () => {
    const request = new AsyncLocalStorage<string>();
    const writer = createRemoteCache();
    const reader = createRemoteCache();
    const run = sqlite();
    const stores: Array<string | undefined> = [];
    vi.mocked(query).mockImplementation(async (statement) => {
      stores.push(request.getStore());
      return run(statement);
    });

    await request.run("request", async () => {
      await writer.set("k", entry("hello"));
      await reader.get("k", []);
    });

    expect(stores).toEqual([undefined, undefined]);
  });

  it("misses when Turso fails to read", async () => {
    vi.mocked(query).mockImplementation(failQuery(sqlite(), "SELECT value"));

    expect(await createRemoteCache().get("k", [])).toBeUndefined();
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ key: "k" }),
      "Failed to read a cache entry from Turso",
    );
  });

  it("serves its stale entry when Turso fails to read", async () => {
    const cache = createRemoteCache();
    await cache.set("k", entry("hello"));
    vi.advanceTimersByTime(900_000);
    vi.mocked(query).mockImplementation(failQuery(sqlite(), "SELECT value"));

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ key: "k" }),
      "Failed to read a cache entry from Turso",
    );
  });

  it("keeps an entry in memory when Turso fails to write it", async () => {
    vi.mocked(query).mockImplementation(failQuery(sqlite(), "INSERT"));
    const cache = createRemoteCache();

    await cache.set("k", entry("hello"));

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(log.warn).toHaveBeenCalledWith(
      expect.objectContaining({ key: "k" }),
      "Failed to write a cache entry to Turso",
    );
  });

  it("doesn't store an entry whose render failed", async () => {
    const cache = createRemoteCache();

    await cache.set("k", Promise.reject(new Error("render")));

    expect(await cache.get("k", [])).toBeUndefined();
    expect(await selectRows(query, "SELECT key FROM cache_entries")).toEqual(
      [],
    );
  });

  it("keeps an entry over a megabyte in base64 to memory", async () => {
    const cache = createRemoteCache();

    await cache.set("k", entry("x".repeat(786_433)));

    expect(await cache.get("k", [])).toBeDefined();
    expect(await createRemoteCache().get("k", [])).toBeUndefined();
  });

  it("drops the least recently used entries past its memory budget", async () => {
    const cache = createRemoteCache(10);
    vi.mocked(query).mockImplementation(failQuery(sqlite(), "INSERT"));
    await cache.set("a", entry("aaaa"));
    await cache.set("b", entry("bbbb"));
    await read(cache, "a");

    await cache.set("c", entry("cccc"));

    expect(await read(cache, "a")).toBeDefined();
    expect(await read(cache, "b")).toBeUndefined();
    expect(await read(cache, "c")).toBeDefined();
  });

  it("keeps the render that finishes last", async () => {
    const cache = createRemoteCache();
    const { promise, resolve } = Promise.withResolvers<CacheEntry>();
    const slow = cache.set("k", promise);
    const fast = cache.set("k", entry("fast"));

    await fast;
    resolve(await entry("slow"));
    await slow;

    expect(await read(cache, "k")).toMatchObject({ text: "slow" });
  });

  it("waits for an entry being stored", async () => {
    const cache = createRemoteCache();
    const { promise, resolve } = Promise.withResolvers<CacheEntry>();
    const storing = cache.set("k", promise);

    const reading = read(cache, "k");
    resolve(await entry("hello"));
    await storing;

    expect(await reading).toMatchObject({ text: "hello" });
  });

  it("serves an entry from memory while Turso is still writing it", async () => {
    const run = sqlite();
    const { promise: written, resolve: finish } = Promise.withResolvers<void>();
    vi.mocked(query).mockImplementation(async (statement) => {
      if (statement.sql.startsWith("INSERT")) await written;
      return run(statement);
    });
    const cache = createRemoteCache();

    const storing = cache.set("k", entry("hello"));

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    finish();
    await storing;
  });

  it("keeps a short-lived entry to memory", async () => {
    const cache = createRemoteCache();

    await cache.set("k", entry("hello", { revalidate: 60 }));

    expect(await cache.get("k", [])).toBeDefined();
    expect(await createRemoteCache().get("k", [])).toBeUndefined();
  });

  it("doesn't read Turso for a stale entry it keeps to memory", async () => {
    const cache = createRemoteCache();
    await cache.set("k", entry("hello", { revalidate: 60 }));
    vi.advanceTimersByTime(60_000);
    vi.mocked(query).mockClear();

    expect(await read(cache, "k")).toMatchObject({ text: "hello" });
    expect(query).not.toHaveBeenCalled();
  });

  it("keeps a newer row over an older render", async () => {
    await createRemoteCache().set("k", entry("new"));
    await createRemoteCache().set("k", entry("old", { timestamp: NOW - 1000 }));

    expect(await read(createRemoteCache(), "k")).toMatchObject({ text: "new" });
  });

  it("takes another replica's renewal once its own entry is stale", async () => {
    const cache = createRemoteCache();
    await cache.set("k", entry("old"));
    vi.advanceTimersByTime(900_000);
    await createRemoteCache().set("k", entry("new"));

    expect(await read(cache, "k")).toMatchObject({ text: "new" });
  });

  describe("tags", () => {
    it("ignores tags updated before the entry", async () => {
      const cache = createRemoteCache();
      await cache.updateTags(["a"]);
      vi.advanceTimersByTime(1000);
      await cache.set("k", entry("hello", { tags: ["a", "b"] }));

      expect(await read(cache, "k")).toEqual({
        text: "hello",
        revalidate: 900,
      });
    });

    it("expires a tag that went stale without an expiry", async () => {
      const cache = createRemoteCache();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await cache.updateTags(["a"], {});
      expect(await read(cache, "k")).toEqual({ text: "hello", revalidate: -1 });

      await cache.updateTags(["a"]);
      expect(await cache.get("k", [])).toBeUndefined();
    });

    it("misses an entry whose tag expired", async () => {
      const cache = createRemoteCache();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await cache.updateTags(["a"]);

      expect(await cache.get("k", [])).toBeUndefined();
      expect(await cache.getExpiration(["a", "b"])).toBe(NOW + 1000);
    });

    it("serves an entry whose tag went stale for revalidation", async () => {
      const cache = createRemoteCache();
      await cache.set("k", entry("hello", { tags: ["a"] }));
      vi.advanceTimersByTime(1000);

      await cache.updateTags(["a"], { expire: 60 });

      expect(await read(cache, "k")).toEqual({ text: "hello", revalidate: -1 });
      expect(await cache.getExpiration(["a"])).toBe(NOW + 61_000);
    });
  });
});

describe("pruneRemoteCache", () => {
  it("logs nothing when no entry has expired", async () => {
    await pruneRemoteCache();

    expect(log.info).not.toHaveBeenCalled();
  });

  it("deletes the entries past their expiry", async () => {
    vi.useFakeTimers({ now: NOW });
    const cache = createRemoteCache();
    await cache.set("old", entry("a", { expire: 60 }));
    await cache.set("new", entry("b", { expire: 3600 }));
    await cache.set("forever", entry("c", { expire: Infinity }));
    vi.advanceTimersByTime(60_000);

    await pruneRemoteCache();

    expect(
      await selectRows(query, "SELECT key FROM cache_entries ORDER BY key"),
    ).toEqual([{ key: "forever" }, { key: "new" }]);
  });
});

describe("cache-handler.mjs", () => {
  it("forwards to the handler registered at boot", async () => {
    const registered = getGlobal(REMOTE_CACHE_KEY, () => createRemoteCache());

    await remoteCache.set("k", entry("hello"));

    expect(await read(registered, "k")).toMatchObject({ text: "hello" });
  });

  it("caches in memory until one is registered", async () => {
    await remoteCache.set("k", entry("hello"));

    expect(await read(remoteCache, "k")).toMatchObject({ text: "hello" });
    expect(await selectRows(query, "SELECT key FROM cache_entries")).toEqual(
      [],
    );
  });
});

describe("startRemoteCache", () => {
  it("registers the handler and prunes expired entries", async () => {
    vi.useFakeTimers({ now: NOW });
    await createRemoteCache().set("old", entry("a", { expire: 60 }));
    vi.advanceTimersByTime(60_000);

    startRemoteCache();
    await vi.waitFor(async () => {
      expect(await selectRows(query, "SELECT key FROM cache_entries")).toEqual(
        [],
      );
    });
    await remoteCache.set("k", entry("hello"));

    expect(await read(createRemoteCache(), "k")).toMatchObject({
      text: "hello",
    });
  });

  it("logs a prune that fails", async () => {
    vi.mocked(query).mockImplementation(failQuery(sqlite(), "DELETE"));

    startRemoteCache();

    await vi.waitFor(() => {
      expect(log.warn).toHaveBeenCalledWith(
        expect.anything(),
        "Failed to prune the remote cache",
      );
    });
  });
});
