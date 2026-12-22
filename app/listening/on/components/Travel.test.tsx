import { describe, expect, it, vi } from "bun:test";

import { render, renderHook } from "@testing-library/react";
import { use } from "react";

import type { Day } from "@/lib/dates";

import {
  TravelContext,
  TravelPending,
  type TravelPendingProps,
} from "./Travel";

// Oct 14, 2012's page, travelling to `target`.
const renderPending = (of: TravelPendingProps["of"], target: Day) =>
  render(
    <TravelContext
      value={{
        date: "2012-10-14",
        target,
        travel: vi.fn(),
        scrub: vi.fn(),
        release: vi.fn(),
        cancel: vi.fn(),
        claimFocus: () => false,
        going: undefined,
      }}
    >
      <TravelPending of={of}>
        <p>Shown</p>
      </TravelPending>
    </TravelContext>,
  ).container.firstElementChild;

describe("TravelPending", () => {
  it.each([
    ["day", "2012-10-02", true],
    ["month", "2012-10-02", false],
    ["month", "2008-02-14", true],
  ] as const)("of the %s, travelling to %s, dims: %s", (of, target, dims) => {
    expect(renderPending(of, target)?.hasAttribute("data-pending")).toBe(dims);
  });
});

describe("TravelContext", () => {
  it("hands no focus to a strip outside time travel", () => {
    const { result } = renderHook(() => use(TravelContext));

    expect(result.current.claimFocus("2012-10-14")).toBe(false);
  });
});
