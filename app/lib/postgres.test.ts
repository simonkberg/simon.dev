// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from "bun:test";

import { PGLiteSocketServer } from "@electric-sql/pglite-socket";
import { context, trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";

import { resetPostgres } from "@/mocks/postgres";

import { log } from "./log";
import { type Client, connect } from "./postgres";

const exporter = new InMemorySpanExporter();

let server: PGLiteSocketServer;
let client: Client;

async function startServer(port = 0): Promise<PGLiteSocketServer> {
  const started = new PGLiteSocketServer({
    db: await resetPostgres(["CREATE TABLE t (n BIGINT UNIQUE)"]),
    port,
    maxConnections: 10,
  });
  await started.start();
  return started;
}

beforeEach(async () => {
  trace.setGlobalTracerProvider(
    new BasicTracerProvider({
      spanProcessors: [new SimpleSpanProcessor(exporter)],
    }),
  );
  server = await startServer();
  client = connect(`postgresql://postgres@${server.getServerConn()}/postgres`);
});

afterEach(async () => {
  await server.stop();
  trace.disable();
  context.disable();
  exporter.reset();
});

describe("query", () => {
  it("sends each kind of value and reads it back", async () => {
    const { rows } = await client.query({
      sql: `SELECT $1::text AS text, $2::bigint AS int, $3::text[] AS list,
        $4::bytea AS bytes, $5::text AS nothing, true AS yes`,
      args: [
        "a",
        1_800_000_000_000,
        ["b", 'c,"d"'],
        new Uint8Array([0, 255]),
        null,
      ],
    });

    expect(rows).toEqual([
      {
        text: "a",
        int: 1_800_000_000_000,
        list: ["b", 'c,"d"'],
        bytes: Buffer.from([0, 255]),
        nothing: null,
        yes: true,
      },
    ]);
  });

  it("counts the rows a write changed", async () => {
    expect(
      await client.query({ sql: "INSERT INTO t VALUES (1), (2)" }),
    ).toEqual({ rows: [], rowsAffected: 2 });
  });
});

describe("transaction", () => {
  it("gives each statement's result, and not its lock's", async () => {
    expect(
      await client.transaction(
        [
          { sql: "INSERT INTO t VALUES ($1)", args: [1] },
          { sql: "SELECT n FROM t" },
        ],
        { lock: "t" },
      ),
    ).toEqual([
      { rows: [], rowsAffected: 1 },
      { rows: [{ n: 1 }], rowsAffected: 1 },
    ]);
  });

  it("applies nothing when a statement fails", async () => {
    await expect(
      client.transaction([
        { sql: "INSERT INTO t VALUES (1)" },
        { sql: "INSERT INTO t VALUES (1)" },
      ]),
    ).rejects.toThrow("duplicate key");

    expect((await client.query({ sql: "SELECT n FROM t" })).rows).toEqual([]);
  });
});

// Only the connecting: the in-process server doesn't pass notifications between connections.
describe("listen", () => {
  it("keeps trying while the server is away, warning once", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    const port = Number(server.getServerConn().split(":").at(-1));
    await server.stop();
    const onListen = vi.fn();
    client.listen("news", vi.fn(), onListen);
    await vi.waitFor(() => expect(log.warn).toHaveBeenCalled());
    await vi.advanceTimersByTimeAsync(5_000);

    server = await startServer(port);
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(5_000);
      expect(onListen).toHaveBeenCalled();
    });

    expect(log.warn).toHaveBeenCalledExactlyOnceWith(
      { err: expect.any(Error), channel: "news" },
      "Not listening to Postgres",
    );
  });
});

it("names spans by what their statements share", async () => {
  await client.query({ sql: "SELECT 1" });
  await client.transaction([{ sql: "SELECT 1" }, { sql: "SELECT 2" }]);
  await client.transaction([{ sql: "SELECT 1" }, { sql: "DELETE FROM t" }]);

  expect(exporter.getFinishedSpans().map(({ name }) => name)).toEqual([
    "SELECT postgres",
    "BATCH SELECT postgres",
    "BATCH postgres",
  ]);
});

describe("clientFromEnv", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("connects once", async () => {
    const { clientFromEnv } = await import("./postgres");

    const first = clientFromEnv();

    expect(first).toBeDefined();
    expect(clientFromEnv()).toBe(first);
  });

  it("has no client without a database", async () => {
    vi.stubEnv("DATABASE_URL", undefined);
    const { clientFromEnv } = await import("./postgres");

    expect(clientFromEnv()).toBeUndefined();
  });
});
