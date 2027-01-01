import { dayName, days, MONTHS } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { centered } from "../text";

const silent = days.flatMap((plays, day) => (plays === 0 ? [day] : []));
const LAST_SILENT = silent.at(-1) ?? 0;

const OPENING =
  "Every block is a day. The brighter it is, the more you played.";
const SPEECH = `The ${silent.length} red ones had no music at all. The last was ${dayName(LAST_SILENT)}. I have not slept since.`;

const LABEL = "days without music";
const LONGEST_MONTH = 31;
const START = 0.6;
const DAYS_PER_SECOND = 120;

function sector(plays: number) {
  if (plays === 0) return { character: "x", fg: COLOR.white, bg: COLOR.red };
  const style = { fg: COLOR.cyan, bg: COLOR.blue };
  if (plays < 60) return { character: "░", ...style };
  if (plays < 115) return { character: "▒", ...style };
  if (plays < 170) return { character: "▓", ...style };
  return { character: "█", fg: COLOR.yellow, bg: COLOR.blue };
}

export const silence: Chapter = {
  id: "silence",
  caption: `${OPENING} ${SPEECH}`,
  draw(stage) {
    const { grid } = stage;
    const done = stage.after(START, days.length / DAYS_PER_SECOND);
    const content = stage.present(
      [
        { text: OPENING, start: 0.8 },
        { text: SPEECH, start: done + 0.4 },
      ],
      { contentWidth: 70 },
    );
    const scale = grid.vertical ? 1 : 2;
    const { x, y, width } = content;
    const height = MONTHS.length * scale + 2;
    grid.box({ x, y, width, height }, { title: "DEFRAG 2026:" });

    const head = Math.floor(stage.count(START, DAYS_PER_SECOND, days.length));
    const rowWidth = 4 + LONGEST_MONTH * scale;
    const inset = grid.vertical ? centered(rowWidth, width) : 2;
    const blank = { fg: COLOR.grey, bg: COLOR.blue };
    MONTHS.forEach(({ name, start, end }, month) => {
      const row = y + 1 + month * scale;
      const label = { fg: COLOR.cyan, bg: COLOR.blue };
      grid.text(x + inset, row, name.slice(0, 3), label);
      for (let day = start; day < end; day++) {
        const { character, ...style } =
          day < head ? sector(days[day] ?? 0) : { character: "·", ...blank };
        const left = x + inset + 4 + (day - start) * scale;
        const block = { x: left, y: row, width: scale, height: scale };
        grid.fill(block, character, style);
      }
    });

    if (grid.vertical && stage.time >= done) {
      const count = String(silent.length);
      const countWidth = grid.letteringWidth(count) + 2;
      const left = x + centered(countWidth + LABEL.length, width);
      grid.lettering(left, y + height + 2, count, COLOR.red);
      const style = { fg: COLOR.white };
      grid.text(left + countWidth, y + height + 4, LABEL, style);
    }
    if (stage.time > START && stage.time < done && head % 4 === 0) {
      stage.beep(1100 + ((head * 131) % 600), 0.008, 0.008);
    }
    if (!stage.still) {
      for (const day of silent) {
        stage.beepAt(START + (day + 1) / DAYS_PER_SECOND, 130, 0.06, 0.012);
      }
    }
    grid.status("Defragmenting. Keep your headphones on.");
  },
};
