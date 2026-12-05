import "server-only";
import { AsyncLocalStorage } from "node:async_hooks";

import type { CacheEntry, CacheHandler } from "next/cache";
import { LRUCache } from "next/dist/server/lib/lru-cache";
import { z } from "zod";

import { getGlobal, repeat } from "@/lib/global";
import { log } from "@/lib/log";
import { query } from "@/lib/turso";

export const REMOTE_CACHE_KEY = "remote-cache";

const MEMORY_BYTES = 50 * 1024 * 1024;
// Larger entries (base64) stay in memory: Turso takes each as one statement's argument.
const MAX_ROW_BYTES = 1024 * 1024;
// Shorter-lived entries stay in memory: a row read costs more than they save.
const MIN_SHARED_SECONDS = 5 * 60;
const PRUNE_MS = 60 * 60 * 1000;

type Stored = Omit<CacheEntry, "value"> & { value: Uint8Array<ArrayBuffer> };

const storedRow = z
  .object({
    value: z.string(),
    tags: z.string(),
    stale: z.number(),
    timestamp: z.number(),
    revalidate: z.number(),
    expiresAt: z.number().nullable(),
  })
  .transform(({ value, tags, expiresAt, ...rest }) => ({
    ...rest,
    value: Uint8Array.from(Buffer.from(value, "base64")),
    tags: z.array(z.string()).parse(JSON.parse(tags)),
    expire: expiresAt === null ? Infinity : (expiresAt - rest.timestamp) / 1000,
  }));

async function readRow(key: string): Promise<Stored | undefined> {
  const { rows } = await query({
    sql: `SELECT value, tags, stale, timestamp, revalidate, expires_at AS expiresAt
      FROM cache_entries WHERE key = ? AND (expires_at IS NULL OR expires_at > ?)`,
    args: [key, Date.now()],
    rows: storedRow,
  });
  return rows[0];
}

async function writeRow(key: string, entry: Stored): Promise<void> {
  const { value } = entry;
  const expiresAt = Number.isFinite(entry.expire)
    ? entry.timestamp + entry.expire * 1000
    : null;
  await query({
    sql: `INSERT INTO cache_entries
      (key, value, tags, stale, timestamp, revalidate, expires_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, tags = excluded.tags,
        stale = excluded.stale, timestamp = excluded.timestamp,
        revalidate = excluded.revalidate, expires_at = excluded.expires_at
      WHERE excluded.timestamp >= cache_entries.timestamp`,
    args: [
      key,
      Buffer.from(value.buffer, value.byteOffset, value.byteLength).toString(
        "base64",
      ),
      JSON.stringify(entry.tags),
      entry.stale,
      entry.timestamp,
      entry.revalidate,
      expiresAt,
    ],
  });
}

const isFresh = (entry: Stored) =>
  entry.timestamp + entry.revalidate * 1000 > Date.now();

const isExpired = (entry: Stored) =>
  entry.timestamp + entry.expire * 1000 <= Date.now();

const isShared = (entry: Stored) =>
  entry.revalidate >= MIN_SHARED_SECONDS &&
  Math.ceil(entry.value.byteLength / 3) * 4 <= MAX_ROW_BYTES;

/**
 * A `"use cache: remote"` handler shared by every replica and deploy: memory in front of
 * Turso's `cache_entries`. A stale memory entry checks Turso first, since another replica
 * may have renewed it. Turso failures read as misses. Tags stay per replica, as in Next's
 * own handler, since no remote entry is tagged yet.
 */
export function createRemoteCache(memoryBytes = MEMORY_BYTES): CacheHandler {
  const memory = new LRUCache<Stored>(
    memoryBytes,
    (entry) => entry.value.byteLength,
  );
  const pending = new Map<string, Promise<unknown>>();
  const expirations = new Map<string, { stale: number; expired: number }>();
  // Inside a request Next's fetch can hang to mark a prerender dynamic, so Turso is called
  // from the context the handler was made in, at boot.
  const outsideRequests = AsyncLocalStorage.snapshot();

  async function load(key: string): Promise<Stored | undefined> {
    await pending.get(key);
    let cached = memory.get(key);
    if (cached && isExpired(cached)) {
      memory.remove(key);
      cached = undefined;
    }
    if (cached && (isFresh(cached) || !isShared(cached))) return cached;
    let stored: Stored | undefined;
    try {
      stored = await outsideRequests(() => readRow(key));
    } catch (err) {
      if (!cached) throw err;
      log.warn({ err, key }, "Failed to read a cache entry from Turso");
      return cached;
    }
    if (!stored || (cached && stored.timestamp <= cached.timestamp)) {
      return cached;
    }
    memory.set(key, stored);
    return stored;
  }

  async function render(
    key: string,
    pendingEntry: Promise<CacheEntry>,
  ): Promise<Stored | undefined> {
    try {
      const { value, ...rest } = await pendingEntry;
      const entry = { ...rest, value: await new Response(value).bytes() };
      memory.set(key, entry);
      return entry;
    } catch (err) {
      // An entry whose render failed partway would serve a partial page.
      log.warn({ err, key }, "Didn't cache an entry that failed to render");
      return undefined;
    }
  }

  return {
    async get(key) {
      let entry: Stored | undefined;
      try {
        entry = await load(key);
      } catch (err) {
        log.warn({ err, key }, "Failed to read a cache entry from Turso");
        return undefined;
      }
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
      // Reads wait only for the render: the Turso write needn't hold them up.
      if (pending.get(key) === rendered) pending.delete(key);
      if (!entry || !isShared(entry)) return;
      try {
        await outsideRequests(() => writeRow(key, entry));
      } catch (err) {
        log.warn({ err, key }, "Failed to write a cache entry to Turso");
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

/** Drops entries past their expiry, which nothing would read again. */
export async function pruneRemoteCache(): Promise<void> {
  const { rowsAffected } = await query({
    sql: "DELETE FROM cache_entries WHERE expires_at <= ?",
    args: [Date.now()],
  });
  if (rowsAffected > 0) log.info({ rowsAffected }, "Pruned the remote cache");
}

/** Hands cache-handler.mjs the Turso-backed handler, once migrations have made its table. */
export function startRemoteCache(): void {
  getGlobal(REMOTE_CACHE_KEY, () => createRemoteCache());
  repeat("remote-cache-prune", async () => {
    await pruneRemoteCache().catch((err: unknown) => {
      log.warn({ err }, "Failed to prune the remote cache");
    });
    return PRUNE_MS;
  });
}
