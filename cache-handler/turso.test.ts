// @vitest-environment node

import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/mocks/node";
import {
  createSqliteExecute,
  createSqliteQuery,
  failQuery,
} from "@/mocks/sqlite";

import { log } from "../app/lib/log.ts";
import { mergeTags } from "./handler.ts";
import handler from "./index.ts";
import { type Execute, sqlStore, storeFromEnv, tursoExecute } from "./turso.ts";

const NOW = 1_000_000_000;
const PIPELINE = "https://cache.turso.io/v2/pipeline";

const stored = {
  value: Uint8Array.from(Buffer.from("hello")),
  tags: ["a"],
  stale: 300,
  timestamp: NOW,
  revalidate: 900,
  expire: 3600,
};

describe("tursoExecute", () => {
  it("runs a statement over the pipeline and decodes its rows", async () => {
    let request: { body: unknown; authorization: string | null } | undefined;
    server.use(
      http.post(PIPELINE, async ({ request: received }) => {
        request = {
          body: await received.json(),
          authorization: received.headers.get("Authorization"),
        };
        return HttpResponse.json({
          results: [
            {
              type: "ok",
              response: {
                type: "execute",
                result: {
                  cols: [
                    { name: "n" },
                    { name: "f" },
                    { name: "t" },
                    { name: "x" },
                  ],
                  rows: [
                    [
                      { type: "integer", value: "1" },
                      { type: "float", value: 1.5 },
                      { type: "text", value: "a" },
                      { type: "null" },
                    ],
                  ],
                  affected_row_count: 0,
                  last_insert_rowid: null,
                },
              },
            },
            { type: "ok", response: { type: "close" } },
          ],
        });
      }),
    );

    const results = await tursoExecute(
      "libsql://cache.turso.io/",
      "token",
    )([{ sql: "SELECT ?, ?, ?, ?", args: [1, 1.5, "a", null] }]);

    expect(results).toEqual([[{ n: 1, f: 1.5, t: "a", x: null }]]);
    expect(request).toEqual({
      authorization: "Bearer token",
      body: {
        requests: [
          {
            type: "execute",
            stmt: {
              sql: "SELECT ?, ?, ?, ?",
              args: [
                { type: "integer", value: "1" },
                { type: "float", value: 1.5 },
                { type: "text", value: "a" },
                { type: "null" },
              ],
            },
          },
          { type: "close" },
        ],
      },
    });
  });

  it("throws on an HTTP error", async () => {
    server.use(
      http.post(PIPELINE, () => new HttpResponse(null, { status: 500 })),
    );

    await expect(
      tursoExecute("libsql://cache.turso.io", "token")([{ sql: "SELECT 1" }]),
    ).rejects.toThrow("Turso API error: 500");
  });

  it.each([
    [
      "a statement's error",
      { results: [{ type: "error", error: { message: "no such table" } }] },
      "Turso query error: no such table",
    ],
    [
      "a body short of the statement",
      { results: [] },
      "Turso query error: no result",
    ],
    [
      "a response that isn't a statement's",
      { results: [{ type: "ok", response: { type: "close" } }] },
      "Turso returned unexpected close result",
    ],
  ])("returns %s as the statement's error", async (_, body, message) => {
    server.use(http.post(PIPELINE, () => HttpResponse.json(body)));

    expect(
      await tursoExecute(
        "libsql://cache.turso.io",
        "token",
      )([{ sql: "SELECT 1" }]),
    ).toEqual([new Error(message)]);
  });
});

describe("sqlStore", () => {
  let execute: Execute;

  let database: ReturnType<typeof createSqliteQuery>;
  let sqlite: Execute;
  const keys = async () =>
    (await sqlite([{ sql: "SELECT key FROM cache_entries ORDER BY key" }]))[0];

  // A store with its table made, counting only the calls after.
  async function readyStore() {
    const store = sqlStore(execute);
    await store.read("k");
    vi.mocked(execute).mockClear();
    return store;
  }

  beforeEach(() => {
    // setImmediate stays real: the store sends its writes on it.
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval"] });
    database = createSqliteQuery();
    sqlite = createSqliteExecute(database);
    execute = vi.fn(sqlite);
  });

  it("makes its table once, then reads what it wrote", async () => {
    const store = sqlStore(execute);

    await store.write("k", stored);
    // Next's longest expire.
    await store.write("long", { ...stored, expire: 0xfffffffe });

    expect(await store.read("k")).toEqual(stored);
    // A week past when it should have been renewed.
    expect(await store.read("long")).toMatchObject({
      expire: 900 + 7 * 24 * 60 * 60,
    });
    expect(
      vi
        .mocked(execute)
        .mock.calls.filter(([statements]) =>
          statements.some(({ sql }) => sql.startsWith("CREATE TABLE")),
        ),
    ).toHaveLength(1);
  });

  it("makes its table again after failing to", async () => {
    vi.mocked(execute).mockImplementation(
      createSqliteExecute(failQuery(database, "CREATE TABLE", { once: true })),
    );
    const store = sqlStore(execute);

    await expect(store.read("k")).rejects.toThrow("boom");
    expect(await store.read("k")).toBeUndefined();
  });

  it("sends the writes made together in one request", async () => {
    const store = await readyStore();

    await Promise.all([store.write("a", stored), store.write("b", stored)]);

    expect(execute).toHaveBeenCalledOnce();
    expect(await keys()).toEqual([{ key: "a" }, { key: "b" }]);
  });

  it("splits a batch past its statement or byte budget, counted as base64", async () => {
    const store = await readyStore();
    const large = { ...stored, value: new Uint8Array(800 * 1024) };

    await Promise.all([
      ...Array.from({ length: 101 }, (_, index) =>
        store.write(`k${index}`, stored),
      ),
      store.write("large1", large),
      store.write("large2", large),
    ]);

    // Each batch also carries its BEGIN and COMMIT.
    expect(
      vi.mocked(execute).mock.calls.map(([statements]) => statements.length),
    ).toEqual([102, 4, 3]);
  });

  it("sends a batch only once the one before it is answered", async () => {
    const store = await readyStore();
    const first = Promise.withResolvers<void>();
    vi.mocked(execute).mockImplementationOnce(async (statements) => {
      await first.promise;
      return sqlite(statements);
    });

    const writes = Promise.all(
      Array.from({ length: 101 }, (_, index) =>
        store.write(`k${index}`, stored),
      ),
    );
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());
    await new Promise(setImmediate);
    expect(execute).toHaveBeenCalledOnce();

    first.resolve();
    await writes;
    expect(execute).toHaveBeenCalledTimes(2);
  });

  it("sends a tick's read batches together", async () => {
    const store = await readyStore();
    const first = Promise.withResolvers<void>();
    vi.mocked(execute).mockImplementationOnce(async (statements) => {
      await first.promise;
      return sqlite(statements);
    });

    const reads = Promise.all(
      Array.from({ length: 101 }, (_, index) => store.read(`k${index}`)),
    );
    await vi.waitFor(() => expect(execute).toHaveBeenCalledTimes(2));

    first.resolve();
    await reads;
  });

  it("sends reads while a write batch is in flight", async () => {
    const store = await readyStore();
    const first = Promise.withResolvers<void>();
    vi.mocked(execute).mockImplementationOnce(async (statements) => {
      await first.promise;
      return sqlite(statements);
    });

    const write = store.write("a", stored);
    await vi.waitFor(() => expect(execute).toHaveBeenCalledOnce());

    expect(await store.read("b")).toBeUndefined();
    first.resolve();
    await write;
  });

  it("rejects a read whose statement fails", async () => {
    const store = await readyStore();
    vi.mocked(execute).mockResolvedValueOnce([new Error("boom")]);

    await expect(store.read("k")).rejects.toThrow("boom");
  });

  it("fails only the write whose statement fails", async () => {
    const store = await readyStore();
    vi.mocked(execute).mockImplementationOnce(async (statements) => [
      ...(await sqlite(statements.slice(0, 1))),
      new Error("boom"),
      ...(await sqlite(statements.slice(2))),
    ]);

    const writes = await Promise.allSettled([
      store.write("a", stored),
      store.write("b", stored),
    ]);

    expect(writes.map(({ status }) => status)).toEqual([
      "rejected",
      "fulfilled",
    ]);
    expect(await keys()).toEqual([{ key: "b" }]);
  });

  it("fails each write of a batch whose commit fails", async () => {
    const store = await readyStore();
    vi.mocked(execute).mockImplementationOnce(async (statements) => [
      ...(await sqlite(statements.slice(0, -1))),
      new Error("busy"),
    ]);

    const writes = await Promise.allSettled([
      store.write("a", stored),
      store.write("b", stored),
    ]);

    expect(writes.map(({ status }) => status)).toEqual([
      "rejected",
      "rejected",
    ]);
  });

  it("stores whole milliseconds", async () => {
    const store = sqlStore(execute);

    await store.write("k", { ...stored, timestamp: NOW + 0.6 });

    expect(await store.read("k")).toMatchObject({
      timestamp: NOW,
      expire: 3600,
    });
  });

  it("tries making its table again after a failure", async () => {
    vi.mocked(execute)
      .mockRejectedValueOnce(new Error("boom"))
      .mockImplementation(sqlite);
    const store = sqlStore(execute);

    await expect(store.read("k")).rejects.toThrow("boom");

    expect(await store.read("k")).toBeUndefined();
  });

  it.each([
    ["a later expiry update", { stale: 0, expired: 4, expiredAt: 6 }],
    ["an earlier one", { stale: 9, expired: 20, expiredAt: 0 }],
    ["a sooner one at once", { stale: 0, expired: 4, expiredAt: 1 }],
    ["a later one at once", { stale: 0, expired: 20, expiredAt: 1 }],
  ])("merges %s into a tag as mergeTags does", async (_, update) => {
    const store = sqlStore(execute);
    const state = { stale: 5, expired: 10, expiredAt: 1 };
    await store.writeTags(
      new Map([
        ["a", state],
        ["b", state],
      ]),
    );
    const cursor = Math.max(
      ...(await store.readTags(0)).values().map(({ id }) => id),
    );

    await store.writeTags(new Map([["a", update]]));

    expect(await store.readTags(cursor)).toEqual(
      new Map([["a", { id: cursor + 1, ...mergeTags(state, update) }]]),
    );
  });

  it("prunes expired entries each hour", async () => {
    const store = sqlStore(execute);
    await store.write("old", { ...stored, expire: 60 });
    await store.write("new", { ...stored, expire: 7200 });
    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(async () => {
      expect(await keys()).toEqual([{ key: "new" }]);
    });
  });

  it("prunes tags a year past their last update", async () => {
    const store = sqlStore(execute);
    await store.writeTags(
      new Map([
        ["old", { stale: NOW, expired: NOW, expiredAt: NOW }],
        ["new", { stale: NOW + 2 * 60 * 60 * 1000, expired: 0, expiredAt: 0 }],
      ]),
    );
    vi.setSystemTime(NOW + 365 * 24 * 60 * 60 * 1000);
    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(async () => {
      expect([...(await store.readTags(0)).keys()]).toEqual(["new"]);
    });
  });

  it("logs a prune that fails", async () => {
    vi.mocked(execute).mockImplementation(
      createSqliteExecute(failQuery(database, "DELETE")),
    );
    await sqlStore(execute).read("k");

    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(() => {
      expect(log.warn).toHaveBeenCalledWith(
        { err: new Error("boom") },
        "Failed to prune the remote cache",
      );
    });
  });
});

describe("storeFromEnv", () => {
  it.each([
    ["no database", {}],
    ["no token", { TURSO_DATABASE_URL: "libsql://app.turso.io" }],
    [
      "a per-environment URL outside an environment",
      {
        TURSO_DATABASE_URL: "libsql://{environment}.turso.io",
        TURSO_AUTH_TOKEN: "t",
      },
    ],
  ])("keeps to memory with %s", (_, env) => {
    expect(storeFromEnv(env)).toBeUndefined();
  });

  it.each([
    [
      "the app's database",
      {
        TURSO_DATABASE_URL: "libsql://app.turso.io",
        TURSO_AUTH_TOKEN: "app-token",
      },
      "https://app.turso.io/v2/pipeline",
      "Bearer app-token",
    ],
    [
      "the environment's database",
      {
        TURSO_DATABASE_URL: "libsql://simondev-{environment}.turso.io",
        TURSO_AUTH_TOKEN: "app-token",
        RAILWAY_ENVIRONMENT_NAME: "PR 12",
      },
      "https://simondev-pr12.turso.io/v2/pipeline",
      "Bearer app-token",
    ],
  ])("uses %s", async (_, env, url, authorization) => {
    const requests: Array<{ url: string; authorization: string | null }> = [];
    server.use(
      http.post("*/v2/pipeline", ({ request }) => {
        requests.push({
          url: request.url,
          authorization: request.headers.get("Authorization"),
        });
        return HttpResponse.json({
          results: [
            {
              type: "ok",
              response: { type: "execute", result: { cols: [], rows: [] } },
            },
          ],
        });
      }),
    );

    // Where the request went is all this checks.
    await storeFromEnv(env)
      ?.read("k")
      .catch(() => {});

    expect(requests).toContainEqual({ url, authorization });
  });
});

describe("index", () => {
  it("exports a handler", () => {
    expect(Object.keys(handler)).toEqual(
      expect.arrayContaining(["get", "set"]),
    );
  });
});
