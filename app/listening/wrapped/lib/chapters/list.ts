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
  reveal: number;
}

interface List {
  title: string;
  file: string;
  color: Color;
  most: number;
  rows: Row[];
}

const LINES_PER_ROW = 2;
const DETAIL_WIDTH = 24;
const ROWS = 10;

export function drawList(
  { grid }: Stage,
  content: Box,
  { title, file, color, most, rows }: List,
) {
  let top = content.y;
  if (!grid.vertical) {
    grid.lettering(content.x, content.y, title, color);
    top += 5;
  }
  const { x, width } = content;
  const height = ROWS * LINES_PER_ROW + 2;
  grid.box({ x, y: top, width, height }, { title: file });
  rows.forEach((row, index) => {
    const { plays, highlight, reveal } = row;
    if (reveal === 0) return;
    const y = top + 1 + index * LINES_PER_ROW;
    const bg = highlight ? COLOR.darkRed : COLOR.blue;
    const line = { x: x + 1, y, width: width - 2, height: LINES_PER_ROW };
    grid.fill(line, " ", { bg });
    const fg = highlight ? COLOR.yellow : COLOR.white;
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
}

/** Rows arrive from the bottom up, the winner last. */
export function arrival(stage: Stage, index: number) {
  const turn = ROWS - 1 - index;
  const start = 0.3 + turn * 0.18;
  stage.noteAt(start, turn / (ROWS - 1));
  return stage.progress(start, 0.7);
}

export const describe = (titles: Title[]) =>
  titles
    .map(
      ({ title, artist, plays }, index) =>
        `${index + 1}. ${title} by ${artist}, ${formatPlays(plays)}.`,
    )
    .join(" ");
