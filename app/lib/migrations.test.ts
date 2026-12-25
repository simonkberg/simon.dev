// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "bun:test";

import { query } from "@/lib/database";
import { log } from "@/lib/log";
import {
  emptyResult,
  failQuery,
  postgresBeforeEach,
  selectRows,
} from "@/mocks/postgres";

import {
  MIGRATIONS,
  runMigrations,
  runMigrationsUntilApplied,
} from "./migrations";

vi.mock(import("@/lib/database"), async () =>
  (await import("@/mocks/postgres")).mockDatabase(),
);

const postgres = postgresBeforeEach(query);

async function appliedVersions(): Promise<unknown[]> {
  const rows = await selectRows(
    query,
    "SELECT version FROM migrations ORDER BY version",
  );
  return rows.map((row) => row["version"]);
}

describe("runMigrations", () => {
  it("should record a checksum for each applied migration", async () => {
    await runMigrations();

    const rows = await selectRows(
      query,
      "SELECT DISTINCT length(checksum) AS length FROM migrations",
    );
    expect(rows).toEqual([{ length: 64 }]);
  });

  it("should refuse to run when an applied migration was edited", async () => {
    await runMigrations();
    await query({
      sql: "UPDATE migrations SET checksum = 'edited' WHERE version IN (1, 3)",
    });

    await expect(runMigrations()).rejects.toThrow(
      "Applied migrations were edited: 1, 3",
    );
  });

  it("should run on a database migrated by newer code, as after a rollback", async () => {
    await runMigrations();
    await query({
      sql: "INSERT INTO migrations VALUES ($1, '2025-01-01T00:00:00.000Z', 'from the future')",
      args: [MIGRATIONS.length + 1],
    });

    await expect(runMigrations()).resolves.toBeUndefined();
  });

  it("should apply only the pending migrations", async () => {
    vi.mocked(query).mockImplementation(
      failQuery(postgres(), String(MIGRATIONS.at(-1))),
    );
    await expect(runMigrations()).rejects.toThrow("boom");
    vi.mocked(query).mockImplementation(postgres());
    vi.mocked(log.info).mockClear();

    await runMigrations();

    expect(await appliedVersions()).toEqual(MIGRATIONS.map((_, i) => i + 1));
    expect(log.info).toHaveBeenCalledTimes(1);
  });

  it("should skip what another replica applied since it read the list", async () => {
    await runMigrations();
    vi.mocked(log.info).mockClear();
    let stale = true;
    vi.mocked(query).mockImplementation(async (statement) => {
      if (stale && statement.sql.startsWith("SELECT version")) {
        stale = false;
        return emptyResult;
      }
      return postgres()(statement);
    });

    await runMigrations();

    expect(await appliedVersions()).toEqual(MIGRATIONS.map((_, i) => i + 1));
    expect(log.info).not.toHaveBeenCalled();
  });

  it("should not record a migration that fails", async () => {
    vi.mocked(query).mockImplementation(
      failQuery(postgres(), String(MIGRATIONS[0])),
    );

    await expect(runMigrations()).rejects.toThrow("boom");
    expect(await appliedVersions()).toEqual([]);
  });
});

describe("runMigrationsUntilApplied", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  it("should retry with capped backoff until the database answers", async () => {
    const outage = new Error("The operation was aborted due to timeout");
    const failures = 6;
    for (let i = 0; i < failures; i++) {
      vi.mocked(query).mockRejectedValueOnce(outage);
    }

    const running = runMigrationsUntilApplied();
    await vi.runAllTimersAsync();
    await running;

    expect(await appliedVersions()).toHaveLength(MIGRATIONS.length);
    expect(vi.mocked(log.error).mock.calls.map(([fields]) => fields)).toEqual(
      [1_000, 2_000, 4_000, 8_000, 16_000, 30_000].map((retryInMs) => ({
        err: outage,
        retryInMs,
      })),
    );
  });
});
