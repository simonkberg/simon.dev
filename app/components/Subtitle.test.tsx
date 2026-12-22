import { describe, expect, it } from "bun:test";

import { render, screen } from "@testing-library/react";

import { Subtitle } from "./Subtitle";

describe("Subtitle", () => {
  it("renders children content", () => {
    render(<Subtitle>Test subtitle</Subtitle>);
    expect(screen.getByText("Test subtitle")).toHaveAttribute(
      "class",
      "subtitle",
    );
  });

  it("adds an extra class name", () => {
    render(<Subtitle className="now-playing">Now</Subtitle>);
    expect(screen.getByText("Now")).toHaveClass("subtitle", "now-playing");
  });
});
