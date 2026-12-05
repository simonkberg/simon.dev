// Next loads this outside the app's bundle, so it can't import app code: instrumentation.ts
// registers the Turso-backed handler (app/lib/remoteCache.ts) once migrations apply. Until
// then, and while building, entries stay in this process's memory.
import { createDefaultCacheHandler } from "next/dist/server/lib/cache-handlers/default.js";

const memory = createDefaultCacheHandler(10 * 1024 * 1024);
const registered = Symbol.for("simon.dev/remote-cache");
const handler = () => globalThis[registered] ?? memory;

const remoteCache = {
  get: (key, softTags) => handler().get(key, softTags),
  set: (key, pendingEntry) => handler().set(key, pendingEntry),
  refreshTags: () => handler().refreshTags(),
  getExpiration: (tags) => handler().getExpiration(tags),
  updateTags: (tags, durations) => handler().updateTags(tags, durations),
};

export default remoteCache;
