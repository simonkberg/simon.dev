import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";

const TRACKS = 20;
const TRACKS_PER_SECOND = 4;

const OPENING =
  "One file left. 27 June, a Saturday, 08:03. You put on an album without one readable letter in its titles.";
const PLAYING = "Now playing: uh. Now playing: no. What IS this.";

const JUNK = "¿¡«»░▒▓▖▗▘▝~^`'.,:;()<>{}|\\/°·öøæçñåéíó";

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

export const noise: Chapter = {
  id: "noise",
  caption: `${OPENING} ${PLAYING}`,
  draw(stage) {
    const { grid } = stage;
    const { x, y, width } = stage.present(
      [
        { text: OPENING, start: 1 },
        { text: PLAYING, start: 5 },
      ],
      { mood: "dizzy" },
    );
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
      stage.beepAt(
        (track + 1) / TRACKS_PER_SECOND,
        100 + scatter(track) * 1500,
      );
    }
    grid.status("C:\\WRAPPED> TYPE 27JUNE.TXT");
  },
};
