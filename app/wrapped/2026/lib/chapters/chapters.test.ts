import { describe, expect, test } from "bun:test";

import { horizontalGrid, readScreen, verticalGrid } from "@/mocks/screen";

import { chapters } from ".";
import data from "../../data.json";
import { days, NOVEMBER_TOTAL, TOTAL } from "../data";
import { CHARACTERS } from "../glyphs";
import type { Grid } from "../Grid";
import { Stage } from "../Stage";

function screenOf(id: string, time: number, grid: Grid, still = false) {
  const chapter = chapters.find((candidate) => candidate.id === id);
  if (!chapter) throw new Error(`No chapter ${id}`);
  const frame = { clock: time, time, previous: time - 0.1, still };
  chapter.draw(new Stage(grid, frame));
  return readScreen(grid);
}

const END = 60;
const formats = [
  ["horizontal", horizontalGrid],
  ["vertical", verticalGrid],
] as const;

describe("the data", () => {
  test("adds up to the scrobbles of 2026", () => {
    expect(days).toHaveLength(365);
    expect(NOVEMBER_TOTAL).toBe(34_719);
    expect(TOTAL).toBe(38_943);
  });

  test("has no characters the screen can't show", () => {
    const text = JSON.stringify(data) + JSON.stringify(chapters);
    const missing = [...new Set(text)].filter(
      (character) => !CHARACTERS.includes(character),
    );
    expect(missing).toEqual([]);
  });
});

describe.each(formats)("in the %s format", (_name, createGrid) => {
  test.each(chapters.map(({ id }) => id))("%s fits on the page", (id) => {
    const screen = screenOf(id, END, createGrid());
    expect(screen.join("").trim()).not.toBe("");
    for (const line of screen.filter((text) => text.includes(" CAT "))) {
      expect(line).toMatch(/╔═+ CAT ═+╗/);
    }
  });

  test("the artists stand in order, strangers and all", () => {
    const screen = screenOf("artists", END, createGrid()).join("\n");
    expect(screen).toMatch(/ 1 Smog[^]* 2 Yo La Tengo[^]*10 Racing/);
    expect(screen).toContain("31 before");
  });

  test("December changes the album of the year", () => {
    const winner = (time: number) =>
      screenOf("albums", time, createGrid()).find((line) => / 1 \S/.test(line));
    expect(winner(5)).toContain("A Duck's Water Off My Back");
    expect(winner(END)).toContain("Songs About Leaving");
  });

  test("the year flies on to 30 November", () => {
    expect(screenOf("year", END, createGrid()).join("\n")).toContain(
      "30 November: ",
    );
  });
});

test("the credits roll before the cat comes back", () => {
  const rolling = screenOf("credits", 8, horizontalGrid()).join("\n");
  expect(rolling).toContain("Music supervision   Simon");
  const after = screenOf("credits", 20, horizontalGrid()).join("\n");
  expect(after).toContain("I left the year running.");
});

test("reduced motion shows the whole night at once", () => {
  const screen = screenOf("night", 1.5, horizontalGrid(), true).join("\n");
  expect(screen).toContain("100 plays of five songs.");
});
