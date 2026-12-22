// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "bun:test";

import { postgresClient, resetPostgres, spiedClient } from "@/mocks/postgres";

import { log } from "../app/lib/log.ts";
import { mergeTags } from "./handler.ts";
import handler from "./index.ts";
import { postgresStore } from "./postgres.ts";

const NOW = 1_000_000_000;

const stored = {
  value: Uint8Array.from(Buffer.from("hello")),
  tags: ["a"],
  stale: 300,
  timestamp: NOW,
  revalidate: 900,
  expire: 3600,
};

describe("postgresStore", () => {
  let client: ReturnType<typeof spiedClient>;

  beforeEach(async () => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval"] });
    client = spiedClient(await resetPostgres());
  });

  it("makes its tables once, then reads what it wrote", async () => {
    const store = postgresStore(client);

    await store.write("k", stored);
    // Next's longest expire.
    await store.write("long", { ...stored, expire: 0xfffffffe });

    expect(await store.read("k")).toEqual(stored);
    // A week past when it should have been renewed.
    expect(await store.read("long")).toMatchObject({
      expire: 900 + 7 * 24 * 60 * 60,
    });
    expect(client.transaction).toHaveBeenCalledOnce();
  });

  it("makes its tables again after failing to", async () => {
    client.fail("CREATE TABLE");
    const store = postgresStore(client);
    await expect(store.read("k")).rejects.toThrow("boom");

    client.fail(undefined);

    expect(await store.read("k")).toBeUndefined();
  });

  it("stores whole milliseconds", async () => {
    const store = postgresStore(client);

    await store.write("k", { ...stored, timestamp: NOW + 0.6 });

    expect(await store.read("k")).toMatchObject({
      timestamp: NOW,
      expire: 3600,
    });
  });

  it.each([
    ["a later expiry update", { stale: 0, expired: 4, expiredAt: 6 }],
    ["an earlier one", { stale: 9, expired: 20, expiredAt: 0 }],
    ["a sooner one at once", { stale: 0, expired: 4, expiredAt: 1 }],
    ["a later one at once", { stale: 0, expired: 20, expiredAt: 1 }],
  ])("merges %s into a tag as mergeTags does", async (_, update) => {
    const store = postgresStore(client);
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
      new Map([["a", { id: expect.any(Number), ...mergeTags(state, update) }]]),
    );
    expect(client.transaction).toHaveBeenLastCalledWith(expect.anything(), {
      lock: "cache-tags",
    });
  });

  it("says when another replica updates tags", async () => {
    const onChange = vi.fn();
    const shared = postgresClient(await resetPostgres());
    postgresStore(shared).watchTags(onChange);
    await vi.waitFor(() => expect(onChange).toHaveBeenCalledOnce());

    const update = { stale: 0, expired: NOW, expiredAt: NOW };
    await postgresStore(shared).writeTags(new Map([["a", update]]));

    await vi.waitFor(() => expect(onChange).toHaveBeenCalledTimes(2));
  });

  it("prunes expired entries each hour", async () => {
    const store = postgresStore(client);
    await store.write("old", { ...stored, expire: 60 });
    await store.write("new", { ...stored, expire: 7200 });
    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(async () => {
      const { rows } = await client.query({
        sql: "SELECT key FROM cache_entries",
      });
      expect(rows).toEqual([{ key: "new" }]);
    });
  });

  it("prunes tags a year past their last update", async () => {
    const store = postgresStore(client);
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
    await postgresStore(client).read("k");
    client.fail("DELETE");

    vi.advanceTimersByTime(60 * 60 * 1000);

    await vi.waitFor(() => {
      expect(log.warn).toHaveBeenCalledWith(
        { err: new Error("boom") },
        "Failed to prune the remote cache",
      );
    });
  });
});

describe("index", () => {
  it("exports a handler", () => {
    expect(Object.keys(handler)).toEqual(
      expect.arrayContaining(["get", "set"]),
    );
  });
});
