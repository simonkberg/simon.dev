import { AsyncLocalStorage } from "node:async_hooks";

import type { CacheEntry, CacheHandler } from "next/cache";

import { log } from "../app/lib/log.ts";
import { MemoryCache } from "./memory.ts";

export type Entry = Omit<CacheEntry, "value"> & {
  value: Uint8Array<ArrayBuffer>;
};

/**
 * When a tag's entries went stale and when they expire, in epoch ms, and when the update that
 * set `expired` ran: the later update's expiry wins, sooner or not, and of two at once the
 * sooner.
 */
export type TagState = { stale: number; expired: number; expiredAt: number };

/** A tag's state as stored, under the id of its last update: later updates get higher ids. */
export type StoredTag = TagState & { id: number };

/** Combines two states of a tag the same in any order, so replicas agree whatever they read. */
export function mergeTags(a: TagState, b: TagState): TagState {
  const later =
    b.expiredAt > a.expiredAt ||
    (b.expiredAt === a.expiredAt && b.expired < a.expired)
      ? b
      : a;
  return {
    stale: Math.max(a.stale, b.stale),
    expired: later.expired,
    expiredAt: later.expiredAt,
  };
}

/** Where entries and tags outlive the process: shared by replicas and deploys. */
export type Store = {
  read(key: string): Promise<Entry | undefined>;
  write(key: string, entry: Entry): Promise<void>;
  /** Tags whose last update's id is past `cursor`. */
  readTags(cursor: number): Promise<Map<string, StoredTag>>;
  /** Merges each update into its tag's stored state. */
  writeTags(updates: Map<string, TagState>): Promise<void>;
  /** Calls back whenever any replica may have updated tags. */
  watchTags(onChange: () => void): void;
};

const MEMORY_BYTES = 50 * 1024 * 1024;
// Larger entries stay in memory: a store takes each as one statement's argument.
const MAX_SHARED_BYTES = 1024 * 1024;
// Shorter-lived entries stay in memory: a row read costs more than they save.
const MIN_SHARED_SECONDS = 5 * 60;
// After a failure, the store is skipped this long, so an outage costs one wait.
const BACKOFF_MS = 30 * 1000;
// The store says when tags change; requests also read them this often, in case word was lost.
const TAGS_REFRESH_MS = 30 * 1000;

const isFresh = (entry: Entry) =>
  entry.timestamp + entry.revalidate * 1000 > Date.now();

const isExpired = (entry: Entry) =>
  entry.timestamp + entry.expire * 1000 <= Date.now();

const isShared = (entry: Entry) =>
  entry.revalidate >= MIN_SHARED_SECONDS &&
  entry.value.byteLength <= MAX_SHARED_BYTES;

/**
 * A `"use cache: remote"` handler: memory in front of an optional store. A stale memory
 * entry checks the store first, since another replica may have renewed it. Store failures
 * read as misses. Tag updates go to the store, which has the other replicas read them.
 */
export function createCacheHandler(store?: Store): CacheHandler {
  const memory = new MemoryCache<Entry>(
    MEMORY_BYTES,
    (entry) => entry.value.byteLength,
  );
  const pending = new Map<string, Promise<unknown>>();
  const reading = new Map<string, Promise<Entry | undefined>>();
  const expirations = new Map<string, TagState>();
  // Inside a request Next's fetch can hang to mark a prerender dynamic, so the store is
  // called from the context the handler was made in, as Next loads it.
  const outsideRequests = AsyncLocalStorage.snapshot();
  // Each backs off apart, so one failing call doesn't stall the others.
  const resumesAt = { entries: 0, tagReads: 0, tagWrites: 0 };
  let tagsCursor = 0;
  let tagsReadAt = -Infinity;
  let tagsLoaded = false;
  let tagsChanged = false;
  let refreshing: Promise<void> | undefined;
  // Updates the store hasn't taken yet, sent again until it does: merging makes that safe.
  const unsent = new Map<string, TagState>();

  async function fromStore<T>(
    kind: keyof typeof resumesAt,
    failure: string,
    fields: Record<string, unknown>,
    call: (store: Store) => Promise<T>,
  ): Promise<T | undefined> {
    if (!store || Date.now() < resumesAt[kind]) return undefined;
    try {
      return await outsideRequests(() => call(store));
    } catch (err) {
      resumesAt[kind] = Date.now() + BACKOFF_MS;
      log.warn({ err, ...fields }, failure);
      return undefined;
    }
  }

  function merge(tags: Map<string, TagState>, tag: string, state: TagState) {
    const current = tags.get(tag);
    tags.set(tag, current ? mergeTags(current, state) : state);
  }

  async function sendTags(): Promise<void> {
    if (unsent.size === 0) return;
    const updates = new Map(unsent);
    unsent.clear();
    const sent = await fromStore(
      "tagWrites",
      "Failed to write cache tags",
      { tags: [...updates.keys()] },
      async (store) => {
        await store.writeTags(updates);
        return true;
      },
    );
    if (sent) return;
    for (const [tag, state] of updates) merge(unsent, tag, state);
  }

  async function readTags(): Promise<void> {
    const changed = await fromStore(
      "tagReads",
      "Failed to read cache tags",
      {},
      (store) => store.readTags(tagsCursor),
    );
    if (!changed) return;
    tagsReadAt = Date.now();
    tagsLoaded = true;
    for (const [tag, { id, ...state }] of changed) {
      tagsCursor = Math.max(tagsCursor, id);
      merge(expirations, tag, state);
    }
  }

  function refresh(): Promise<void> {
    if (refreshing) return refreshing;
    if (tagsChanged) {
      tagsChanged = false;
      // Word from the store means it is back.
      resumesAt.tagReads = 0;
    }
    refreshing = readTags().finally(() => {
      refreshing = undefined;
      // Heard during the read, so maybe too new for it.
      if (tagsChanged) void refresh();
    });
    return refreshing;
  }

  store?.watchTags(() => {
    tagsChanged = true;
    void refresh();
  });

  // Concurrent lookups of one key share its store read.
  function readOnce(key: string): Promise<Entry | undefined> {
    let read = reading.get(key);
    if (!read) {
      read = fromStore(
        "entries",
        "Failed to read cache entry",
        { key },
        (store) => store.read(key),
      ).finally(() => reading.delete(key));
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
        await fromStore(
          "entries",
          "Failed to write cache entry",
          { key },
          (store) => store.write(key, entry),
        );
      }
    },

    async refreshTags() {
      if (!store) return;
      void sendTags();
      // Until a read lands, requests wait on one: they'd serve what any tag invalidated.
      if (tagsLoaded && Date.now() - tagsReadAt < TAGS_REFRESH_MS) return;
      const read = refresh();
      if (!tagsLoaded) await read;
    },

    async getExpiration(tags) {
      return Math.max(
        0,
        ...tags.map((tag) => expirations.get(tag)?.expired ?? 0),
      );
    },

    async updateTags(tags, durations) {
      const now = Date.now();
      const update: TagState = { stale: 0, expired: now, expiredAt: now };
      if (durations) {
        update.stale = now;
        if (durations.expire === undefined) {
          update.expired = 0;
          update.expiredAt = 0;
        } else {
          update.expired = now + durations.expire * 1000;
        }
      }
      for (const tag of tags) {
        merge(expirations, tag, update);
        if (store) merge(unsent, tag, update);
      }
      // Next awaits this in the request that revalidated: this replica already applies it,
      // and the others hear of it once it's stored.
      void sendTags();
    },
  };
}
