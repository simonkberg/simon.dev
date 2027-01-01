import { formatNumber } from "@/lib/formatNumber";

import { monthPlays, MONTHS, SOUND_DAYS, TOTAL } from "../data";
import { COLOR } from "../glyphs";
import type { Grid } from "../Grid";
import type { Chapter } from "../Stage";
import { centered } from "../text";

const most = Math.max(...monthPlays);
const fewest = Math.min(...monthPlays);
const nameOf = (plays: number) => MONTHS[monthPlays.indexOf(plays)]?.name ?? "";

const OPENING = `You played ${formatNumber(TOTAL)} songs in 2026. That is about ${SOUND_DAYS} days of sound.`;
const DETAIL = `${nameOf(most)} was the loudest month, with ${formatNumber(most)}. ${nameOf(fewest)} was the quietest, with ${formatNumber(fewest)}.`;

interface Tower {
  x: number;
  bottom: number;
  width: number;
  height: number;
  loudest: boolean;
}

function drawTower(grid: Grid, { x, bottom, width, height, loudest }: Tower) {
  const front = loudest ? COLOR.yellow : COLOR.cyan;
  const side = loudest ? COLOR.orange : COLOR.lightBlue;
  const top = bottom - height;
  grid.fill({ x, y: top + 1, width, height }, "█", { fg: front });
  grid.fill({ x: x + width, y: top, width: 1, height }, "█", { fg: side });
  grid.fill({ x: x + 1, y: top, width, height: 1 }, "▄", { fg: COLOR.white });
}

export const year: Chapter = {
  id: "year",
  caption: `${OPENING} ${DETAIL} ${MONTHS.map(({ name }, month) => `${name}: ${formatNumber(monthPlays[month] ?? 0)}.`).join(" ")}`,
  draw(stage) {
    const { grid } = stage;
    const { x, y, width, height } = stage.present(
      [
        { text: OPENING, start: 1.2 },
        { text: DETAIL, start: 4 },
      ],
      { contentWidth: 66 },
    );
    const count = formatNumber(TOTAL);
    const countWidth = grid.letteringWidth(count);
    const countX = grid.vertical ? x + centered(countWidth, width) : x;
    grid.lettering(countX, y, count, COLOR.yellow, stage.progress(0.2, 0.8));
    if (!grid.vertical) {
      const right = x + countWidth + 2;
      grid.text(right, y + 4, "songs", { fg: COLOR.white });
    }

    const gap = grid.vertical ? 2 : 1;
    const step = Math.floor((width + gap) / MONTHS.length);
    const bottom = y + height - (grid.vertical ? 3 : 2);
    const room = bottom - y - 7;
    MONTHS.forEach(({ name }, month) => {
      const plays = monthPlays[month] ?? 0;
      const left = x + month * step;
      const start = 0.4 + month * 0.1;
      const grown = stage.progress(start, 0.8);
      stage.noteAt(start, plays / most);
      const tall = Math.max(1, Math.round((plays / most) * room * grown));
      const loudest = plays === most;
      const tower = {
        x: left,
        bottom,
        width: step - gap - 1,
        height: tall,
        loudest,
      };
      drawTower(grid, tower);
      const label = name.slice(0, grid.vertical ? 1 : 3);
      grid.text(left, bottom + 1, label, { fg: COLOR.silver });
      if (grown < 1 || (grid.vertical && !loudest)) return;
      const style = { fg: loudest ? COLOR.yellow : COLOR.white };
      const value = `${formatNumber(plays / 1000, 1)}k`;
      const from = Math.min(left, x + width - value.length);
      grid.text(from, bottom - tall - 1, value, style);
    });
    grid.status("C:\\WRAPPED> CHART YEAR.WKS");
  },
};
