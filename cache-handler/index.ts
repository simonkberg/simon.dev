// Next loads this file itself, outside the app's bundle and lifecycle: it imports no app
// code and sets up its own table, so the cache could live in another database.
import { createCacheHandler } from "./handler.ts";
import { storeFromEnv } from "./turso.ts";

export default createCacheHandler(storeFromEnv(process.env));
