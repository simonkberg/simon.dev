import { beforeEach, expect, it, vi } from "bun:test";

import { ExpiringNames } from "./ExpiringNames";

const onChange = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  onChange.mockReset();
});

it("drops a name some time after it was last added", () => {
  const names = new ExpiringNames(1_000);
  names.add("alice", onChange);
  vi.advanceTimersByTime(900);
  names.add("alice", onChange);
  vi.advanceTimersByTime(999);
  expect(names.names()).toEqual(["alice"]);
  expect(onChange).toHaveBeenCalledOnce();

  vi.advanceTimersByTime(1);

  expect(names.names()).toEqual([]);
  expect(onChange).toHaveBeenCalledTimes(2);
});

it("tells of a deleted name only if it was there", () => {
  const names = new ExpiringNames(1_000);
  names.add("alice", vi.fn());

  names.delete("bob", onChange);
  expect(onChange).not.toHaveBeenCalled();
  names.delete("alice", onChange);

  expect(onChange).toHaveBeenCalledOnce();
  expect(names.names()).toEqual([]);
});
