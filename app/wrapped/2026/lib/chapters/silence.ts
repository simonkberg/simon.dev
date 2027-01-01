import { formatNumber } from "@/lib/formatNumber";

import {
  dayName,
  days,
  MONTHS,
  NOVEMBER_DAYS,
  NOVEMBER_TOTAL,
  playsThrough,
} from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";

const silent = days
  .slice(0, NOVEMBER_DAYS)
  .flatMap((plays, day) => (plays === 0 ? [day] : []));
const LAST_SILENT = silent.at(-1) ?? 0;

const SPEECH = `${silent.length} days without a single song. I call those bad sectors. The last one is ${dayName(LAST_SILENT)}, and I have not slept since. December? It says unread. Do not worry about it.`;

const START = 0.6;
const DAYS_PER_SECOND = 75;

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
  caption: `A disk map with a block for every day, ${formatNumber(NOVEMBER_TOTAL)} plays in all. ${SPEECH}`,
  draw(stage) {
    const { grid } = stage;
    const done = stage.after(START, NOVEMBER_DAYS / DAYS_PER_SECOND);
    const content = stage.present([{ text: SPEECH, start: done + 0.4 }], {
      contentWidth: 70,
    });
    const scale = grid.vertical ? 1 : 2;
    const { x, y, width } = content;
    const height = MONTHS.length * scale + 2;
    grid.box({ x, y, width, height }, { title: "DEFRAG 2026:" });

    const head = Math.floor(stage.count(START, DAYS_PER_SECOND, NOVEMBER_DAYS));
    const blank = { fg: COLOR.grey, bg: COLOR.blue };
    MONTHS.forEach(({ name, start, end }, month) => {
      const row = y + 1 + month * scale;
      const label = { fg: COLOR.cyan, bg: COLOR.blue };
      grid.text(x + 2, row, name.slice(0, 3), label);
      for (let day = start; day < end; day++) {
        const { character, ...style } =
          day < head ? sector(days[day] ?? 0) : { character: "·", ...blank };
        const left = x + 6 + (day - start) * scale;
        const block = { x: left, y: row, width: scale, height: scale };
        grid.fill(block, character, style);
      }
    });

    if (grid.vertical) {
      const plays = formatNumber(playsThrough(head));
      grid.lettering(x, y + height + 1, plays, COLOR.yellow);
      const found = silent.filter((day) => day < head).length;
      const text = `songs, and ${found} days of silence`;
      grid.text(x, y + height + 7, text, { fg: COLOR.white });
    }
    if (stage.time > START && stage.time < done && head % 4 === 0) {
      stage.beep(1100 + ((head * 131) % 600), 0.008, 0.008);
    }
    grid.status("Defragmenting. Keep your headphones on.");
  },
};
