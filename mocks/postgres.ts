import { beforeEach, vi } from "bun:test";

import { PGlite } from "@electric-sql/pglite";
import { z } from "zod";

import type {
  batch,
  BatchResults,
  listen,
  query,
  QueryResult,
} from "@/lib/database";
import type { Client, Row, Value } from "@/lib/postgres";

export const emptyResult: QueryResult = { rows: [], rowsAffected: 0 };

// Started on import, since a busy CI runner can take longer than a hook's 5 seconds.
const postgres = await PGlite.create();
let stopListening: (() => Promise<void>)[] = [];

/** An empty Postgres running in this process. One serves a whole test file, since each takes a second to start. */
export async function resetPostgres(
  setup: readonly string[] = [],
): Promise<PGlite> {
  await Promise.all(stopListening.map((stop) => stop()));
  stopListening = [];
  await postgres.exec(
    ["DROP SCHEMA public CASCADE", "CREATE SCHEMA public", ...setup].join(";"),
  );
  return postgres;
}

const run = async (db: Pick<PGlite, "query">, sql: string, args?: Value[]) => {
  const { rows, affectedRows = 0 } = await db.query<Row>(sql, args);
  return { rows, rowsAffected: affectedRows };
};

function listenOn(
  db: PGlite,
  channel: string,
  onNotify: (payload: string) => void,
  onListen?: () => void,
): void {
  void db.listen(channel, onNotify).then((stop) => {
    stopListening.push(() => stop());
    onListen?.();
  });
}

/** The client postgres.ts makes, over an in-process database, so tests exercise the real SQL. */
export const postgresClient = (db: PGlite): Client => ({
  query: ({ sql, args }) => run(db, sql, args),
  transaction: (statements) =>
    db.transaction(async (transaction) => {
      const results = [];
      for (const { sql, args } of statements) {
        results.push(await run(transaction, sql, args));
      }
      return results;
    }),
  listen: (...args) => listenOn(db, ...args),
});

async function createQuery(db: PGlite): Promise<typeof query> {
  const client = postgresClient(db);
  // Imported ahead of the queries, which tests with fake timers wait for in one turn.
  const { parseResult } =
    await vi.importActual<typeof import("@/lib/database")>("@/lib/database");
  return async (statement) =>
    parseResult(await client.query(statement), statement);
}

const rowSchema = z.record(z.string(), z.unknown());

// Reads the test database as it stands, to assert on what the code under test wrote.
export async function selectRows(
  run: typeof query,
  sql: string,
  args?: Value[],
): Promise<Row[]> {
  return (await run({ sql, args, rows: rowSchema })).rows;
}

// Gives the mocked query a fresh database before each test; call the result for it.
export function postgresBeforeEach(
  mocked: typeof query,
  setup: readonly string[] = [],
): () => typeof query {
  let run: typeof query;
  beforeEach(async () => {
    run = await createQuery(await resetPostgres(setup));
    vi.mocked(mocked).mockImplementation(run);
  });
  return () => run;
}

// Rejects statements starting with prefix and runs the rest.
export function failQuery(
  run: typeof query,
  prefix: string,
  { error = new Error("boom") }: { error?: Error } = {},
): typeof query {
  return async (statement) => {
    if (statement.sql.startsWith(prefix)) throw error;
    return run(statement);
  };
}

// The database as a mock module: `batch` runs through `query`, so give `query` an implementation.
export function mockDatabase(): {
  query: typeof query;
  batch: typeof batch;
  listen: typeof listen;
} {
  // A mock's call signature drops the generics, though it runs the same function.
  const query = vi.fn() as typeof import("@/lib/database").query;
  return {
    query,
    batch: vi.fn(queryBatch(query)) as typeof batch,
    listen: vi.fn<typeof listen>(async (...args) =>
      listenOn(postgres, ...args),
    ),
  };
}

// Goes through the given query, so failures a test injects there reach batches too.
// Queued, since overlapping batches would nest BEGIN on the one shared connection.
export function queryBatch(run: typeof query): typeof batch {
  let queue: Promise<unknown> = Promise.resolve();
  return (statements) => {
    const done = queue.then(async () => {
      await run({ sql: "BEGIN" });
      try {
        const results: QueryResult<unknown>[] = [];
        for (const statement of statements) results.push(await run(statement));
        await run({ sql: "COMMIT" });
        return results as BatchResults<typeof statements>;
      } catch (err) {
        await run({ sql: "ROLLBACK" }).catch(() => {});
        throw err;
      }
    });
    queue = done.catch(() => {});
    return done;
  };
}

/** The client with every call to it recorded, failing statements that start with `failing`. */
export function spiedClient(db: PGlite) {
  const client = postgresClient(db);
  let failing: string | undefined;
  const check = (statements: readonly { sql: string }[]) => {
    if (failing === undefined) return;
    const prefix = failing;
    if (statements.some(({ sql }) => sql.startsWith(prefix))) {
      throw new Error("boom");
    }
  };
  return {
    query: vi.fn<Client["query"]>(async (statement) => {
      check([statement]);
      return client.query(statement);
    }),
    transaction: vi.fn<Client["transaction"]>(async (statements) => {
      check(statements);
      return client.transaction(statements);
    }),
    // Quiet unless a test calls back, so what each reads doesn't hang on timing.
    listen: vi.fn<Client["listen"]>(),
    fail(prefix: string | undefined) {
      failing = prefix;
    },
  };
}
