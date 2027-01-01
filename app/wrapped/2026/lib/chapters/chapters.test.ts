import { describe, expect, test } from "bun:test";

import { horizontalGrid, readScreen, verticalGrid } from "@/mocks/screen";

import { chapters } from ".";
import data from "../../data.json";
import { days, NOVEMBER_TOTAL, TOTAL } from "../data";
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

test.each(formats)("every credit fits in the %s format", (_name, create) => {
  const shortest = create === horizontalGrid ? 2 : 0.53;
  const grid = new Grid(shortest, () => []);
  const screen = screenOf("credits", 10, grid).join("\n");
  expect(screen).toContain("Starring");
  expect(screen).toContain("Stunts   the keyboard");
});

test("the credits roll before the cat comes back", () => {
  const rolling = screenOf("credits", 8, horizontalGrid()).join("\n");
  expect(rolling).toContain("Music supervision   Simon");
  const greeted = screenOf("credits", 15, horizontalGrid()).join("\n");
  expect(greeted).toContain("YONE WHO STAYED UP");
  const after = screenOf("credits", 30, horizontalGrid()).join("\n");
  expect(after).toContain("I left the year running.");
});

test("reduced motion shows the credits without rolling them", () => {
  const screen = screenOf("credits", 0.5, horizontalGrid(), true).join("\n");
  expect(screen).toContain("Starring   Smog");
  expect(screen).toContain("GREETINGS TO Smog * Yo La Tengo");
  expect(screen).toContain("WHO STAYED UP WITH US");
});

test("reduced motion shows the whole night at once", () => {
  const screen = screenOf("night", 1.5, horizontalGrid(), true).join("\n");
  expect(screen).toContain("100 plays of five songs.");
});

test("the cat crashes on the album without letters", () => {
  const before = screenOf("crash", 5.9, horizontalGrid()).join("\n");
  expect(before).toContain("27 June, 08:03");
  const after = screenOf("crash", 20, horizontalGrid()).join("\n");
  expect(after).toContain("A fatal exception has occurred in module CAT.");
});

test.each([
  ["night", 100],
  ["crash", 20],
])("%s beeps for every song", (id, songs) => {
  const chapter = chapters.find((candidate) => candidate.id === id);
  const grid = horizontalGrid();
  let beeps = 0;
  for (let time = 0.1; time < 30; time += 0.1) {
    const frame = { clock: time, time, previous: time - 0.1, still: false };
    const stage = new Stage(grid, frame);
    chapter?.draw(stage);
    // The cat's voice and the crash itself last shorter and longer.
    const length = id === "night" ? 0.1 : 0.03;
    beeps += stage.sounds.filter(({ seconds }) => seconds === length).length;
  }
  expect(beeps).toBe(songs);
});
