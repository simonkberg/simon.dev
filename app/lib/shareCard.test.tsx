// @vitest-environment node
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { oklchToHex, panesHex } from "@/mocks/panes";

import { color, shareCard, Stems } from "./shareCard";

vi.mock(import("next/cache"), () => ({ cacheLife: vi.fn() }));

describe("color", () => {
  // Chromium's own conversions, read back from a canvas.
  it.each([
    ["oklch(0.145 0.008 260)", "#080a0e"],
    ["oklch(0.68 0.014 260)", "#9399a1"],
    ["oklch(0.78 0.17 345)", "#ff87d0"],
  ])("is converted like a browser does: %s is %s", (oklch, hex) => {
    expect(oklchToHex(oklch)).toBe(hex);
  });

  it.each(Object.entries(color))("matches panes' dark %s", (name, hex) => {
    const property = `--${name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    expect(panesHex(property, "dark")).toBe(hex);
  });
});

describe("shareCard", () => {
  it("renders a PNG", async () => {
    const response = await shareCard({ window: "home" }, <div>body</div>);

    expect(response.headers.get("content-type")).toBe("image/png");
    const png = new Uint8Array(await response.arrayBuffer());
    expect([...png.subarray(1, 4)]).toEqual([0x50, 0x4e, 0x47]);
  });
});

describe("Stems", () => {
  it("leaves out the average while the only bucket fills up", () => {
    const html = renderToStaticMarkup(
      <Stems
        counts={[{ label: "2026", count: 10, current: true }]}
        width={100}
        height={50}
        annotated
      />,
    );

    expect(html).toContain("2026");
    expect(html).not.toContain("avg");
  });
});
