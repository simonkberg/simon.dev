import { describe, expect, test } from "bun:test";

import { horizontalGrid, readScreen, verticalGrid } from "@/mocks/screen";

import { chapters } from ".";
import data from "../../data.json";
import { days, EMO, genres, sum, TOTAL } from "../data";
import { CHARACTERS } from "../glyphs";
import { Grid } from "../Grid";
import { Stage } from "../Stage";

function screenOf(id: string, time: number, grid: Grid, still = false) {
  const chapter = chapters.find((candidate) => candidate.id === id);
  if (!chapter) throw new Error(`No chapter ${id}`);
  const frame = { clock: time, time, previous: time - 0.1, still };
  chapter.draw(new Stage(grid, frame));
  return readScreen(grid);
}

const END = 60;
const STEP = 0.5;
const formats = [
  ["horizontal", horizontalGrid],
  ["vertical", verticalGrid],
] as const;

describe("the data", () => {
  test("adds up to the scrobbles of 2026", () => {
    expect(days).toHaveLength(365);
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
  test.each(chapters)("$id plays through with its boxes whole", (chapter) => {
    const grid = createGrid();
    for (let time = STEP; time <= END; time += STEP) {
      grid.clear();
      const frame = { clock: time, time, previous: time - STEP, still: false };
      chapter.draw(new Stage(grid, frame));
      const screen = readScreen(grid);
      expect(screen.at(-1)).not.toBe("");
      for (const line of screen.filter((text) => text.includes(" CAT "))) {
        expect(line).toMatch(/╔═+ CAT ═+╗/);
      }
    }
  });

  test("the artists stand in order, strangers and all", () => {
    const screen = screenOf("artists", END, createGrid()).join("\n");
    expect(screen).toMatch(/ 1 Smog[^]* 2 Yo La Tengo[^]*10 Sparklehorse/);
    expect(screen).toContain("31 before");
  });

  test.each(chapters)(
    "$id never takes a word away once it is up",
    (chapter) => {
      const words = (time: number) => screenOf(chapter.id, time, createGrid());
      const last = words(END);
      for (let time = STEP; time < END / 2; time += STEP) {
        const gone = words(time).flatMap((line, y) =>
          [...line.matchAll(/\p{L}/gu)].filter(
            ({ 0: letter, index }) => last[y]?.charAt(index) !== letter,
          ),
        );
        expect(gone).toEqual([]);
      }
    },
  );

  test("the favourites go month by month", () => {
    const screen = screenOf("favourites", END, createGrid()).join("\n");
    expect(screen).toMatch(/Jan Blonde Redhead[^]*Aug Smog[^]*Dec Pinegrove/);
  });
});

test("the months' totals stay apart in every shape of window", () => {
  for (const aspect of [1.55, 1.6, 1.65, 1.7, 1.78, 2]) {
    const screen = screenOf("year", END, new Grid(aspect, () => []));
    const totals = screen.flatMap((line) => line.match(/\d\.\dk(?!\d)/g) ?? []);
    expect(totals).toHaveLength(12);
  }
});

test("reduced motion shows the cat's lines whole", () => {
  const screen = screenOf("songs", 2.5, horizontalGrid(), true).join("\n");
  expect(screen).toContain("all the words. I am a");
});

test("December really had more emo than the rest of the year", () => {
  const months = genres.find(({ name }) => name === EMO)?.months ?? [];
  expect(months[11]).toBeGreaterThan(sum(months.slice(0, 11)));
});
