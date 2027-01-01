import { EMO, genres, MONTHS, sum } from "../data";
import { COLOR, type Color } from "../glyphs";
import type { Box, Grid } from "../Grid";

const COLORS: Color[] = [
  COLOR.lightBlue,
  COLOR.green,
  COLOR.purple,
  COLOR.yellow,
  COLOR.silver,
  COLOR.teal,
  COLOR.cyan,
  COLOR.red,
  COLOR.orange,
  COLOR.blue,
];

export const genreColor = (name: string) =>
  COLORS[genres.findIndex((genre) => genre.name === name)] ?? COLOR.silver;

export const percent = (share: number) => `${Math.round(share * 100)}%`;

// Emo on top, where its December stands out.
const stack = [
  ...genres.filter(({ name }) => name !== EMO),
  ...genres.filter(({ name }) => name === EMO),
];

/** A month's colours from the bottom up, in as many steps as asked for. */
function column(month: number, steps: number, emoOnly: boolean): Color[] {
  const total = sum(stack.map(({ months }) => months[month] ?? 0));
  const colors: Color[] = [];
  let plays = 0;
  for (const { name, months } of stack) {
    plays += months[month] ?? 0;
    const top = Math.round((plays / total) * steps);
    const color = emoOnly && name !== EMO ? COLOR.grey : genreColor(name);
    while (colors.length < top) colors.push(color);
  }
  return colors;
}

interface Chart {
  /** How many months have been read. */
  months: number;
  /** Greys out every other genre. */
  emoOnly?: boolean;
}

/** The genres month by month in a window. Returns where the text beside it goes. */
export function drawGenres(
  grid: Grid,
  content: Box,
  { months, emoOnly = false }: Chart,
) {
  grid.box(content, { title: "GENRES.SYS", bg: COLOR.black });
  const columnWidth = grid.vertical ? 3 : 2;
  const width = columnWidth - 1;
  const height = content.height - (grid.vertical ? 14 : 3);
  const x = content.x + 2;
  const y = content.y + 1;
  MONTHS.forEach(({ name }, month) => {
    const left = x + month * columnWidth;
    const read = month < months;
    const fg = read ? COLOR.white : COLOR.grey;
    grid.text(left, y + height, name.slice(0, width), { fg });
    if (!read) {
      grid.fill({ x: left, y, width, height }, "·", { fg });
      return;
    }
    const colors = column(month, height * 2, emoOnly);
    for (let row = 0; row < height; row++) {
      const [bg, upper] = colors.slice(row * 2, row * 2 + 2);
      const cell = { x: left, y: y + height - 1 - row, width, height: 1 };
      if (bg === upper) grid.fill(cell, "█", { fg: bg });
      else grid.fill(cell, "▀", { fg: upper, bg });
    }
  });
  return grid.vertical
    ? { left: x, top: y + height + 2 }
    : { left: x + MONTHS.length * columnWidth + 1, top: y + 1 };
}
