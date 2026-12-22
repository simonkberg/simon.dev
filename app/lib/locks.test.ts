// @vitest-environment node

import { expect, it, vi } from "bun:test";

import { query } from "@/lib/database";
import { postgresBeforeEach } from "@/mocks/postgres";

import { releaseLock, tryLock } from "./locks";
import { BOOTSTRAP } from "./migrations";

vi.mock(import("@/lib/database"), async () =>
  (await import("@/mocks/postgres")).mockDatabase(),
);

postgresBeforeEach(query, BOOTSTRAP);

it("should refuse a lock someone else holds, until it expires", async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  await tryLock("job", "first", 1_000);

  expect(await tryLock("job", "second", 1_000)).toBe(false);
  vi.setSystemTime(1_001_001);
  expect(await tryLock("job", "second", 1_000)).toBe(true);
});

it("should extend a lock for its owner", async () => {
  vi.useFakeTimers({ now: 1_000_000 });
  await tryLock("job", "first", 1_000);
  vi.setSystemTime(1_000_500);

  expect(await tryLock("job", "first", 1_000)).toBe(true);
  vi.setSystemTime(1_001_001);
  expect(await tryLock("job", "second", 1_000)).toBe(false);
});

it("should release a lock only for its owner", async () => {
  await tryLock("job", "first", 60_000);

  await releaseLock("job", "second");
  expect(await tryLock("job", "second", 60_000)).toBe(false);
  await releaseLock("job", "first");
  expect(await tryLock("job", "second", 60_000)).toBe(true);
});
