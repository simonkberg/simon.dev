import { expect, test, vi } from "bun:test";

import { render, screen } from "@testing-library/react";

import WrappedPage from "./page";

vi.mock(import("./components/Wrapped"), () => ({
  Wrapped: () => <p>the show</p>,
}));

test("shows the wrapped among the listening pages", () => {
  render(<WrappedPage />);

  expect(screen.getByText("wrapped")).toHaveAttribute("aria-current", "page");
  expect(
    screen.getByRole("heading", { name: "2026 Wrapped" }),
  ).toBeInTheDocument();
  expect(screen.getByText("the show")).toBeInTheDocument();
});
