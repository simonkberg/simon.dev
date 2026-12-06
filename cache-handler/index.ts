// Next loads this file itself, outside the app's bundle and lifecycle: it imports only app
// modules that import nothing of the app's (by relative .ts path), and sets up its own
// table, so the cache could live in another database.
import { createCacheHandler } from "./handler.ts";
import { storeFromEnv } from "./turso.ts";

export default createCacheHandler(storeFromEnv(process.env));
