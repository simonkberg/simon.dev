import { COLOR } from "../glyphs";
import type { Chapter, Stage } from "../Stage";
import { wrap } from "../text";

const TRACKS = 20;
const TRACKS_PER_SECOND = 4;
const CRASH_AT = 6;

const SPEECH =
  "Now playing: uh. Now playing: no. What IS this. There are twenty of th";
const ERROR = [
  "A fatal exception has occurred in module CAT.",
  "Cause: an album by Four Tet, under another name, without one readable letter in its titles.",
  "You played all 20 tracks in a row, from 08:03 on a Saturday, and three of them again that afternoon.",
  "* Press Next to feed the cat",
  "* Press it twice to pretend this was fine",
];

const JUNK = "¿¡«»░▒▓▖▗▘▝~^`'.,:;()<>{}|\\/°·öøæçñåéíó";

/** The same number from 0 to 1 for the same seed. */
const scatter = (seed: number) => {
  const value = Math.sin(seed) * 43758.5453;
  return value - Math.floor(value);
};

function junk(track: number, length: number, tick: number) {
  return Array.from({ length }, (_, index) => {
    const restless = scatter(index * 3.3 + track) > 0.7;
    const seed = track * 91.7 + index * 12.9 + (restless ? tick : 0);
    return JUNK[Math.floor(scatter(seed) * JUNK.length)];
  }).join("");
}

const TITLE_COLORS = [
  COLOR.white,
  COLOR.yellow,
  COLOR.pink,
  COLOR.lime,
  COLOR.red,
];

function drawTracks(stage: Stage) {
  const { grid } = stage;
  const content = stage.present([{ text: SPEECH, start: 1 }], {
    mood: "dizzy",
  });
  const { x, y, width } = content;
  const height = TRACKS + 2;
  grid.box({ x, y, width, height }, { title: "27 June, 08:03" });
  const shown = Math.floor(stage.count(0, TRACKS_PER_SECOND, TRACKS));
  const tick = Math.floor(stage.motion * 9);
  for (let track = 0; track < shown; track++) {
    const line = y + 1 + track;
    const number = String(track + 1).padStart(2);
    const length = 10 + Math.floor(scatter(track * 7.1) * (width - 18));
    const fg = TITLE_COLORS[track % TITLE_COLORS.length];
    const bg = COLOR.blue;
    grid.text(x + 2, line, number, { fg: COLOR.cyan, bg });
    grid.text(x + 6, line, junk(track, length, tick), { fg, bg });
    stage.beepAt(track / TRACKS_PER_SECOND, 100 + scatter(track) * 1500);
  }
  for (const when of [2.5, 3.8, 4.8, 5.5]) stage.glitchAt(when, when / 8);
  grid.status("C:\\WRAPPED> TYPE 27JUNE.TXT");
}

function drawCrash(stage: Stage) {
  const { grid } = stage;
  grid.backdrop(COLOR.blue);
  stage.glitchAt(CRASH_AT, 1);
  stage.beepAt(CRASH_AT, 60, 0.4, 0.06);
  const x = grid.vertical ? 3 : 14;
  const width = grid.width - x * 2;
  grid.lettering(x, 4, "(x.x)", COLOR.white);
  const bg = COLOR.blue;
  let y = 12;
  let typed = (stage.time - CRASH_AT - 0.3) * 90;
  for (const paragraph of ERROR) {
    for (const line of wrap(paragraph, width)) {
      const shown = stage.still ? line.length : Math.max(0, typed);
      grid.text(x, y, line.slice(0, shown), { fg: COLOR.white, bg });
      typed -= line.length;
      y += 1;
    }
    y += 1;
  }
  grid.status("SYSTEM HALTED");
}

export const crash: Chapter = {
  id: "crash",
  caption: `27 June, 08:03. ${SPEECH}. ${ERROR.slice(0, 3).join(" ")}`,
  draw(stage) {
    if (stage.time < CRASH_AT) drawTracks(stage);
    else drawCrash(stage);
  },
};
