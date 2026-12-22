// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "bun:test";

import { z } from "zod";

import { postgresClient, resetPostgres } from "@/mocks/postgres";

import { batch, listen, query } from "./database";
import { type Client, clientFromEnv } from "./postgres";

vi.mock(import("./postgres"), async (importOriginal) => ({
  ...(await importOriginal()),
  clientFromEnv: vi.fn<typeof clientFromEnv>(),
}));

let client: Client;

beforeEach(async () => {
  client = postgresClient(
    await resetPostgres(["CREATE TABLE t (n BIGINT UNIQUE)"]),
  );
  vi.mocked(clientFromEnv).mockReturnValue(client);
});

const count = async () => {
  const { rows } = await query({
    sql: "SELECT count(*) AS count FROM t",
    rows: z.object({ count: z.number() }),
  });
  return rows[0]?.count;
};

describe("query", () => {
  it("should return the rows as the schema parses them", async () => {
    const { rows } = await query({
      sql: "SELECT $1::bigint AS at",
      args: [7],
      rows: z.object({ at: z.number().transform((ms) => new Date(ms)) }),
    });

    expect(rows).toEqual([{ at: new Date(7) }]);
  });

  it("should count the rows a write changed", async () => {
    expect(await query({ sql: "INSERT INTO t VALUES (1), (2)" })).toEqual({
      rows: [],
      rowsAffected: 2,
    });
  });

  it("should throw when a row doesn't match the schema", async () => {
    await expect(
      query({ sql: "SELECT NULL AS at", rows: z.object({ at: z.number() }) }),
    ).rejects.toThrow("Postgres rows didn't match in SELECT NULL AS at");
  });

  it("should throw when a statement without a schema returns rows", async () => {
    await expect(query({ sql: "SELECT 1" })).rejects.toThrow(
      "Postgres returned rows without a schema in SELECT 1",
    );
  });

  it("should throw without a database", async () => {
    vi.mocked(clientFromEnv).mockReturnValue(undefined);

    await expect(query({ sql: "SELECT 1" })).rejects.toThrow(
      "DATABASE_URL names no database",
    );
  });
});

describe("batch", () => {
  it("should give each statement its own result", async () => {
    await expect(
      batch([
        { sql: "INSERT INTO t VALUES ($1)", args: [1] },
        { sql: "SELECT n FROM t", rows: z.object({ n: z.number() }) },
      ]),
    ).resolves.toEqual([
      { rows: [], rowsAffected: 1 },
      { rows: [{ n: 1 }], rowsAffected: expect.any(Number) },
    ]);
  });

  it("should apply nothing when a statement fails", async () => {
    await expect(
      batch([
        { sql: "INSERT INTO t VALUES (1)" },
        { sql: "INSERT INTO t VALUES (1)" },
      ]),
    ).rejects.toThrow("duplicate key");

    expect(await count()).toBe(0);
  });
});

it("listen should hear a channel once it is listening", async () => {
  const onNotify = vi.fn();
  await new Promise<void>((resolve, reject) => {
    listen("news", onNotify, resolve).catch(reject);
  });

  await client.query({ sql: "SELECT pg_notify('news', 'hello')" });

  expect(onNotify).toHaveBeenCalledExactlyOnceWith("hello");
});
