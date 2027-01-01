import { type Bitmap, CHARACTERS } from "@/wrapped/2026/lib/glyphs";
import { Grid } from "@/wrapped/2026/lib/Grid";

/** Lettering without a canvas: a solid block, eight pixels to a character like the font. */
const lettering = (text: string): Bitmap =>
  Array.from({ length: 10 }, () =>
    Array.from({ length: text.length * 8 }, () => true),
  );

export const horizontalGrid = () => new Grid(16 / 10, lettering);
export const verticalGrid = () => new Grid(9 / 18, lettering);

/** What the grid shows, as lines of text. */
export const readScreen = ({ cells, columns, rows }: Grid) =>
  Array.from({ length: rows }, (_row, y) =>
    Array.from({ length: columns }, (_column, x) => {
      const index = ((rows - 1 - y) * columns + x) * 4;
      return CHARACTERS[cells[index] ?? 0];
    })
      .join("")
      .trimEnd(),
  );
