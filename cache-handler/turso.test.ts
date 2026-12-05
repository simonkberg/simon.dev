// @vitest-environment node

import { http, HttpResponse } from "msw";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { server } from "@/mocks/node";
import { createSqliteExecute } from "@/mocks/sqlite";

import handler from "./index.ts";
import {
  type Execute,
  prune,
  sqlStore,
  storeFromEnv,
  tursoExecute,
} from "./turso.ts";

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
      "no such table",
    ],
    ["a body without results", {}, "no result"],
  ])("returns %s as the statement's error", async (_, body, message) => {
    server.use(http.post(PIPELINE, () => HttpResponse.json(body)));

    expect(
      await tursoExecute(
        "libsql://cache.turso.io",
        "token",
      )([{ sql: "SELECT 1" }]),
    ).toEqual([new Error(`Turso query error: ${message}`)]);
  });
});

describe("sqlStore", () => {
  let execute: Execute;

  let sqlite: Execute;
  const keys = async () =>
    (await sqlite([{ sql: "SELECT key FROM cache_entries ORDER BY key" }]))[0];

  beforeEach(() => {
    // setImmediate stays real: the store sends its writes on it.
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval"] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    sqlite = createSqliteExecute();
    execute = vi.fn(sqlite);
  });

  it("makes its table once, then reads what it wrote", async () => {
    const store = sqlStore(execute);

    await store.write("k", stored);
    await store.write("forever", { ...stored, expire: Infinity });

    expect(await store.read("k")).toEqual(stored);
    expect(await store.read("forever")).toMatchObject({ expire: Infinity });
    expect(
      vi
        .mocked(execute)
        .mock.calls.filter(([statements]) =>
          statements.some(({ sql }) => sql.startsWith("CREATE TABLE")),
        ),
    ).toHaveLength(1);
  });

  it("sends the writes made together in one request", async () => {
    const store = sqlStore(execute);
    await store.read("k");
    vi.mocked(execute).mockClear();

    await Promise.all([store.write("a", stored), store.write("b", stored)]);

    expect(execute).toHaveBeenCalledOnce();
    expect(await keys()).toEqual([{ key: "a" }, { key: "b" }]);
  });

  it("splits a batch past its statement or byte budget, counted as base64", async () => {
    const store = sqlStore(execute);
    await store.read("k");
    vi.mocked(execute).mockClear();
    const large = { ...stored, value: new Uint8Array(800 * 1024) };

    await Promise.all([
      ...Array.from({ length: 101 }, (_, index) =>
        store.write(`k${index}`, stored),
      ),
      store.write("large1", large),
      store.write("large2", large),
    ]);

    expect(
      vi.mocked(execute).mock.calls.map(([statements]) => statements.length),
    ).toEqual([100, 2, 1]);
  });

  it("rejects a read whose statement fails", async () => {
    const store = sqlStore(execute);
    await store.read("k");
    vi.mocked(execute).mockResolvedValueOnce([new Error("boom")]);

    await expect(store.read("k")).rejects.toThrow("boom");
  });

  it("fails only the write whose statement fails", async () => {
    const store = sqlStore(execute);
    await store.read("k");
    vi.mocked(execute).mockImplementationOnce(async (statements) => [
      new Error("boom"),
      ...(await sqlite(statements.slice(1))),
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

  it("fails each write of a batch whose request fails", async () => {
    const store = sqlStore(execute);
    await store.read("k");
    vi.mocked(execute).mockRejectedValueOnce(new Error("boom"));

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

  it("prunes expired entries each hour", async () => {
    const store = sqlStore(execute);
    await store.write("old", { ...stored, expire: 60 });
    await store.write("new", { ...stored, expire: 7200 });
    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(async () => {
      expect(await keys()).toEqual([{ key: "new" }]);
    });
  });

  it("logs a prune that fails", async () => {
    vi.mocked(execute).mockImplementation(async (statements) => {
      if (statements.some(({ sql }) => sql.startsWith("DELETE"))) {
        throw new Error("boom");
      }
      return sqlite(statements);
    });
    await sqlStore(execute).read("k");

    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(() => {
      expect(console.warn).toHaveBeenCalledWith(
        "Failed to prune the remote cache: Error: boom",
      );
    });
  });
});

describe("prune", () => {
  it("deletes only the entries past their expiry", async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    const execute = createSqliteExecute();
    const store = sqlStore(execute);
    await store.write("old", { ...stored, expire: 60 });
    await store.write("forever", { ...stored, expire: Infinity });
    vi.advanceTimersByTime(60_000);

    await prune(execute);

    expect(await execute([{ sql: "SELECT key FROM cache_entries" }])).toEqual([
      [{ key: "forever" }],
    ]);
  });
});

describe("storeFromEnv", () => {
  it.each([
    ["no database", {}],
    ["no token", { TURSO_DATABASE_URL: "libsql://app.turso.io" }],
    [
      "half of its own database",
      {
        CACHE_DATABASE_URL: "libsql://cache.turso.io",
        TURSO_DATABASE_URL: "libsql://app.turso.io",
        TURSO_AUTH_TOKEN: "app-token",
      },
    ],
    [
      "a per-environment URL outside an environment",
      {
        TURSO_DATABASE_URL: "libsql://{environment}.turso.io",
        TURSO_AUTH_TOKEN: "t",
      },
    ],
    [
      "a build",
      {
        TURSO_DATABASE_URL: "libsql://app.turso.io",
        TURSO_AUTH_TOKEN: "t",
        NEXT_PHASE: "phase-production-build",
      },
    ],
  ])("keeps to memory with %s", (_, env) => {
    expect(storeFromEnv(env)).toBeUndefined();
  });

  it.each([
    [
      "its own database over the app's",
      {
        CACHE_DATABASE_URL: "libsql://cache.turso.io",
        CACHE_AUTH_TOKEN: "cache-token",
        TURSO_DATABASE_URL: "libsql://app.turso.io",
        TURSO_AUTH_TOKEN: "app-token",
      },
      "https://cache.turso.io/v2/pipeline",
      "Bearer cache-token",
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
