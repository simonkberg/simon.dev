import { describe, expect, it } from "bun:test";

import { render } from "@testing-library/react";

import { Skeleton } from "./Skeleton";

describe("Skeleton", () => {
  it("sets its width", () => {
    const { container } = render(<Skeleton width={12} />);

    expect(
      container
        .querySelector<HTMLElement>(".skeleton")
        ?.style.getPropertyValue("--width"),
    ).toBe("12ch");
  });
});
