import { formatNumber, formatPlays } from "@/lib/formatNumber";

import type { Title } from "../data";
import { COLOR, type Color } from "../glyphs";
import type { Box } from "../Grid";
import type { Stage } from "../Stage";
import { truncate } from "../text";

export interface Row {
  /** Where it stands, 0 for the top. Fractions are on the way between places. */
  position: number;
  title: string;
  detail: string;
  plays: number;
  highlight: boolean;
  /** 0 to 1, how much of the bar has grown in. */
  reveal: number;
}

interface List {
  title: string;
  file: string;
  color: Color;
  /** The plays that fill a whole bar. */
  most: number;
  rows: Row[];
}

const LINES_PER_ROW = 2;
const DETAIL_WIDTH = 24;
export const ROWS = 10;

/** A top ten in a window, with the title in large letters where there is room. */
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
  for (const row of rows) {
    const { position, plays, highlight, reveal } = row;
    if (position > ROWS - 1 || reveal === 0) continue;
    const y = top + 1 + Math.round(position * LINES_PER_ROW);
    const bg = highlight ? COLOR.darkRed : COLOR.blue;
    const line = { x: x + 1, y, width: width - 2, height: LINES_PER_ROW };
    grid.fill(line, " ", { bg });
    const fg = highlight ? COLOR.yellow : COLOR.white;
    const rank = String(Math.round(position) + 1).padStart(2);
    const count = formatNumber(Math.round(plays)).padStart(5);
    grid.text(x + 2, y, rank, { fg: COLOR.cyan, bg });
    grid.text(x + 5, y, truncate(row.title, width - 13), { fg, bg });
    grid.text(x + width - 7, y, count, { fg, bg });
    const detail = truncate(row.detail, DETAIL_WIDTH);
    const room = width - 9 - DETAIL_WIDTH;
    const bar = Math.round((plays / most) * room * reveal);
    grid.text(x + 5, y + 1, "▀".repeat(bar), { fg: color, bg });
    grid.text(x + 6 + bar, y + 1, detail, { fg: COLOR.silver, bg });
  }
}

/** Rows arrive from the bottom up, the winner last. */
export const arrival = (stage: Stage, index: number, start: number) =>
  stage.progress(start + (ROWS - 1 - index) * 0.18, 0.7);

/** A top list in words. */
export const describe = (titles: Title[]) =>
  titles
    .map(
      ({ title, artist, plays }, index) =>
        `${index + 1}. ${title} by ${artist}, ${formatPlays(plays)}.`,
    )
    .join(" ");
