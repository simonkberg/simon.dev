import { describe, expect, it } from "bun:test";

import { render, screen } from "@testing-library/react";

import { RecentTracksListSkeleton } from "./RecentTracksListSkeleton";

describe("RecentTracksListSkeleton", () => {
  it("announces loading without exposing the placeholder list", () => {
    render(<RecentTracksListSkeleton />);

    expect(screen.getByRole("status")).toHaveTextContent("Loading");
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });
});
