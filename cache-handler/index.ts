// Next loads this file itself, outside the app's bundle and lifecycle: it imports only app
// modules that import nothing of the app's (by relative .ts path), and sets up its own
// tables, so the cache could live in another database.
import { clientFromEnv } from "../app/lib/postgres.ts";
import { createCacheHandler } from "./handler.ts";
import { postgresStore } from "./postgres.ts";

const client = clientFromEnv();

// Memory only without a database.
export default createCacheHandler(client && postgresStore(client));
