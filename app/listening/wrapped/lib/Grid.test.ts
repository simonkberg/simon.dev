import { describe, expect, test } from "bun:test";

import { horizontalGrid, readScreen, verticalGrid } from "@/mocks/screen";

import { Grid } from "./Grid";

const pageOf = ({ width, height, vertical }: Grid) => ({
  width,
  height,
  vertical,
});

describe("Grid", () => {
  test("lays a wide window out horizontally and a tall one vertically", () => {
    expect(pageOf(horizontalGrid())).toEqual({
      width: 104,
      height: 33,
      vertical: false,
    });
    expect(pageOf(verticalGrid())).toEqual({
      width: 48,
      height: 48,
      vertical: true,
    });
  });

  test("keeps the page whole in a very wide window, with cells to spare around it", () => {
    const grid = new Grid(4, () => []);
    expect(pageOf(grid)).toMatchObject({ width: 104, height: 30 });
    expect(grid.columns).toBe(240);
    expect(grid.locate(grid.width / 2, grid.height / 2)).toEqual({
      x: 0.5,
      y: 0.5,
    });
  });

  test("draws a titled box", () => {
    const grid = verticalGrid();
    grid.box({ x: 0, y: 0, width: 11, height: 3 }, { title: "CAT" });
    expect(readScreen(grid).slice(0, 3)).toEqual([
      "╔══ CAT ══╗",
      "║         ║",
      "╚═════════╝",
    ]);
  });

  test("keeps the background under text that has none of its own", () => {
    const filled = verticalGrid();
    filled.backdrop(1);
    const before = filled.cells[2];
    filled.fill({ x: 0, y: 0, width: 48, height: 48 }, "x", { fg: 15 });
    expect(filled.cells[2]).toBe(before);
  });

  test("ignores what falls outside the window", () => {
    const grid = verticalGrid();
    grid.text(44, 0, "outside");
    grid.text(0, -1, "above");
    expect(readScreen(grid)[0]?.trim()).toBe("outs");
    expect(readScreen(grid).slice(1).join("")).toBe("");
  });
});
