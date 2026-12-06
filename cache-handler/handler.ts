import { AsyncLocalStorage } from "node:async_hooks";

import type { CacheEntry, CacheHandler } from "next/cache";

import { log } from "../app/lib/log.ts";
import { MemoryCache } from "./memory.ts";

export type Entry = Omit<CacheEntry, "value"> & {
  value: Uint8Array<ArrayBuffer>;
};

/** Where entries outlive the process: shared by replicas and deploys. */
export type Store = {
  read(key: string): Promise<Entry | undefined>;
  write(key: string, entry: Entry): Promise<void>;
};

const MEMORY_BYTES = 50 * 1024 * 1024;
// Larger entries (base64) stay in memory: a store takes each as one statement's argument.
const MAX_SHARED_BYTES = 1024 * 1024;
// Shorter-lived entries stay in memory: a row read costs more than they save.
const MIN_SHARED_SECONDS = 5 * 60;
// After a failure, the store is skipped this long, so an outage costs one wait.
const BACKOFF_MS = 30 * 1000;

/** How long `bytes` grow as base64, the form a store sends them in. */
export const base64Bytes = (bytes: number) => Math.ceil(bytes / 3) * 4;

const isFresh = (entry: Entry) =>
  entry.timestamp + entry.revalidate * 1000 > Date.now();

const isExpired = (entry: Entry) =>
  entry.timestamp + entry.expire * 1000 <= Date.now();

const isShared = (entry: Entry) =>
  entry.revalidate >= MIN_SHARED_SECONDS &&
  base64Bytes(entry.value.byteLength) <= MAX_SHARED_BYTES;

/**
 * A `"use cache: remote"` handler: memory in front of an optional store. A stale memory
 * entry checks the store first, since another replica may have renewed it. Store failures
 * read as misses. Tags stay per replica, as in Next's own handler, since no remote entry is
 * tagged yet.
 */
export function createCacheHandler(store?: Store): CacheHandler {
  const memory = new MemoryCache<Entry>(
    MEMORY_BYTES,
    (entry) => entry.value.byteLength,
  );
  const pending = new Map<string, Promise<unknown>>();
  const reading = new Map<string, Promise<Entry | undefined>>();
  const expirations = new Map<string, { stale: number; expired: number }>();
  // Inside a request Next's fetch can hang to mark a prerender dynamic, so the store is
  // called from the context the handler was made in, as Next loads it.
  const outsideRequests = AsyncLocalStorage.snapshot();
  let storeResumesAt = 0;

  async function fromStore<T>(
    verb: "read" | "write",
    key: string,
    call: (store: Store) => Promise<T>,
  ): Promise<T | undefined> {
    if (!store || Date.now() < storeResumesAt) return undefined;
    try {
      return await outsideRequests(() => call(store));
    } catch (err) {
      storeResumesAt = Date.now() + BACKOFF_MS;
      log.warn({ err, key }, `Failed to ${verb} cache entry`);
      return undefined;
    }
  }

  // Concurrent lookups of one key share its store read.
  function readOnce(key: string): Promise<Entry | undefined> {
    let read = reading.get(key);
    if (!read) {
      read = fromStore("read", key, (store) => store.read(key)).finally(() =>
        reading.delete(key),
      );
      reading.set(key, read);
    }
    return read;
  }

  async function load(key: string): Promise<Entry | undefined> {
    await pending.get(key);
    let cached = memory.get(key);
    if (cached && isExpired(cached)) {
      memory.remove(key);
      cached = undefined;
    }
    if (cached && (isFresh(cached) || !isShared(cached))) return cached;
    const stored = await readOnce(key);
    if (!stored || (cached && stored.timestamp <= cached.timestamp)) {
      return cached;
    }
    memory.set(key, stored);
    return stored;
  }

  async function render(
    key: string,
    pendingEntry: Promise<CacheEntry>,
  ): Promise<Entry | undefined> {
    try {
      const { value, ...rest } = await pendingEntry;
      const entry = { ...rest, value: await new Response(value).bytes() };
      // An older render finishing last mustn't replace a newer one, as in the store.
      const current = memory.get(key);
      if (!current || current.timestamp <= entry.timestamp) {
        memory.set(key, entry);
      }
      return entry;
    } catch (err) {
      // An entry whose render failed partway would serve a partial page.
      log.warn({ err, key }, "Didn't cache an entry that failed to render");
      return undefined;
    }
  }

  return {
    async get(key) {
      const entry = await load(key);
      if (!entry) return undefined;

      let { revalidate } = entry;
      const now = Date.now();
      for (const tag of entry.tags) {
        const state = expirations.get(tag);
        if (!state) continue;
        if (state.expired > entry.timestamp && state.expired <= now) {
          return undefined;
        }
        if (state.stale > entry.timestamp) revalidate = -1;
      }
      return { ...entry, revalidate, value: new Response(entry.value).body! };
    },

    async set(key, pendingEntry) {
      const rendered = render(key, pendingEntry);
      pending.set(key, rendered);
      const entry = await rendered;
      // Reads wait only for the render: the store's write needn't hold them up.
      if (pending.get(key) === rendered) pending.delete(key);
      if (entry && isShared(entry)) {
        await fromStore("write", key, (store) => store.write(key, entry));
      }
    },

    async refreshTags() {},

    async getExpiration(tags) {
      return Math.max(
        0,
        ...tags.map((tag) => expirations.get(tag)?.expired ?? 0),
      );
    },

    async updateTags(tags, durations) {
      const now = Date.now();
      for (const tag of tags) {
        const state = expirations.get(tag) ?? { stale: 0, expired: 0 };
        if (durations) {
          state.stale = now;
          if (durations.expire !== undefined) {
            state.expired = now + durations.expire * 1000;
          }
        } else {
          state.expired = now;
        }
        expirations.set(tag, state);
      }
    },
  };
}
