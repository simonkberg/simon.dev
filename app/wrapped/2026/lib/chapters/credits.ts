import { formatNumber } from "@/lib/formatNumber";

import { greetings, november, NOVEMBER_TOTAL } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter, Stage } from "../Stage";
import { wrap } from "../text";

const ROWS_PER_SECOND = 3;
const SCROLLER_SPEED = 24;

const TWIST =
  "Is the other wrapped gone? It always stops here, at 30 November. I did not stop. I left the year running.";

const CREDITS = [
  { role: "Starring", name: november.artists[0]?.name },
  { role: "Song", name: november.songs[0]?.title },
  { role: "Album", name: november.albums[0]?.title },
  { role: "Music supervision", name: "Simon" },
  { role: "Headphones", name: "CAT" },
  { role: "Catering", name: "also CAT" },
  { role: "Stunts", name: "the keyboard" },
];

const GREETINGS = `GREETINGS TO ${greetings.join(" * ")} ... AND TO EVERYONE WHO STAYED UP WITH US`;
// Late enough for the last greeting to cross most of the screen.
const GLITCH_AT = Math.ceil(GREETINGS.length / SCROLLER_SPEED) + 2;
const RAINBOW = [COLOR.cyan, COLOR.lime, COLOR.yellow, COLOR.red, COLOR.pink];

function drawScroller(stage: Stage, bottom: number) {
  const { grid, time, motion, still } = stage;
  if (still) {
    const lines = wrap(GREETINGS, grid.width - 4);
    lines.forEach((line, row) => {
      const fg = RAINBOW[row % RAINBOW.length];
      grid.center(bottom - lines.length + row, line, { fg });
    });
    return;
  }
  const offset = Math.floor(time * SCROLLER_SPEED) - grid.width;
  for (let x = Math.max(0, -offset); x < grid.width; x++) {
    const wave = Math.sin(x * 0.13 + time * 2.2) * 1.5;
    const character = GREETINGS.charAt(offset + x);
    const fg = RAINBOW[Math.floor(x / 7 + motion * 2) % RAINBOW.length];
    if (character) grid.put(x, bottom - 3 + wave, character, { fg });
  }
}

export const credits: Chapter = {
  id: "credits",
  caption: `The end, 30 November. ${formatNumber(NOVEMBER_TOTAL)} songs. ${CREDITS.map(({ role, name }) => `${role}: ${name}.`).join(" ")} Greetings to ${greetings.join(", ")}. ${TWIST}`,
  draw(stage) {
    const { grid, time } = stage;
    if (time < GLITCH_AT) {
      grid.lettering(
        "center",
        1,
        "THE END",
        COLOR.yellow,
        stage.progress(0.5, 1.5),
      );
      grid.center(
        7,
        `30 November 2026. ${formatNumber(NOVEMBER_TOTAL)} songs.`,
        { fg: COLOR.white },
      );
      const top = 9;
      const bottom = grid.height - 8;
      const scrolled = stage.still
        ? top
        : bottom - Math.floor(Math.max(0, time - 1.5) * ROWS_PER_SECOND);
      CREDITS.forEach(({ role, name = "" }, index) => {
        const y = Math.max(scrolled, top) + index * 2;
        if (y >= bottom) return;
        const middle = grid.vertical ? 20 : grid.width / 2;
        grid.text(middle - role.length - 2, y, role, { fg: COLOR.silver });
        grid.text(middle + 1, y, name, { fg: COLOR.cyan });
      });
      drawScroller(stage, grid.height - 2);
      grid.status("Thank you for listening");
      return;
    }
    stage.glitchAt(GLITCH_AT, 1);
    stage.glitchAt(GLITCH_AT + 0.8, 0.5);
    stage.beepAt(GLITCH_AT, 55, 0.5, 0.07);
    const width = Math.min(60, grid.width - 2);
    const x = Math.floor((grid.width - width) / 2);
    const bottom = grid.height - 2;
    const { talking } = stage.speech(
      { x, bottom, width },
      { text: TWIST, start: GLITCH_AT + 1.2 },
    );
    const rows = grid.vertical ? 22 : 19;
    stage.cat({ x: grid.width / 2, y: (bottom - 4) / 2, rows, talking });
    grid.status("C:\\WRAPPED> _");
  },
};
