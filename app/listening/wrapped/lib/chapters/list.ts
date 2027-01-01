import { formatNumber, formatPlays } from "@/lib/formatNumber";

import type { Title } from "../data";
import { COLOR, type Color } from "../glyphs";
import type { Box } from "../Grid";
import type { Stage } from "../Stage";
import { truncate } from "../text";

interface Row {
  title: string;
  detail: string;
  plays: number;
  highlight: boolean;
}

interface List {
  title: string;
  color: Color;
  rows: Row[];
}

const LINES_PER_ROW = 2;
const DETAIL_WIDTH = 24;
const ROWS = 10;

export const rowStyle = (highlight: boolean) =>
  highlight
    ? { fg: COLOR.yellow, bg: COLOR.darkRed }
    : { fg: COLOR.white, bg: COLOR.blue };

export function drawList(
  stage: Stage,
  content: Box,
  { title, color, rows }: List,
) {
  const { grid } = stage;
  const most = rows[0]?.plays ?? 1;
  let top = content.y;
  if (!grid.vertical) {
    grid.lettering(content.x, content.y, title, color);
    top += 5;
  }
  const { x, width } = content;
  const height = ROWS * LINES_PER_ROW + 2;
  grid.box({ x, y: top, width, height }, { title: `${title}.DB` });
  rows.forEach((row, index) => {
    const { plays, highlight } = row;
    // They arrive from the bottom up, the winner last.
    const turn = ROWS - 1 - index;
    const start = 0.3 + turn * 0.18;
    stage.noteAt(start, turn / (ROWS - 1));
    const reveal = stage.progress(start, 0.7);
    if (reveal === 0) return;
    const y = top + 1 + index * LINES_PER_ROW;
    const { fg, bg } = rowStyle(highlight);
    const line = { x: x + 1, y, width: width - 2, height: LINES_PER_ROW };
    grid.fill(line, " ", { bg });
    const rank = String(index + 1).padStart(2);
    const count = formatNumber(plays).padStart(5);
    grid.text(x + 2, y, rank, { fg: COLOR.cyan, bg });
    grid.text(x + 5, y, truncate(row.title, width - 13), { fg, bg });
    grid.text(x + width - 7, y, count, { fg, bg });
    const detail = truncate(row.detail, DETAIL_WIDTH);
    const room = width - 9 - DETAIL_WIDTH;
    const bar = Math.round((plays / most) * room);
    grid.text(x + 5, y + 1, "▀".repeat(bar * reveal), { fg: color, bg });
    grid.text(x + 6 + bar, y + 1, detail, { fg: COLOR.silver, bg });
  });
  grid.status(`C:\\WRAPPED> TOP ${title} /2026`);
}

/** Rows for songs or albums, the first lit up once it has won. */
export const titleRows = (titles: Title[], won: boolean): Row[] =>
  titles.map(({ title, artist, plays }, index) => ({
    title,
    detail: artist,
    plays,
    highlight: index === 0 && won,
  }));

export const describe = (titles: Title[]) =>
  titles
    .map(
      ({ title, artist, plays }, index) =>
        `${index + 1}. ${title} by ${artist}, ${formatPlays(plays)}.`,
    )
    .join(" ");
