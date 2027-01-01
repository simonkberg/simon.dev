import { type Bitmap, COLOR, type Color, glyphIndex } from "./glyphs";

const BYTES = 4;
const OPAQUE = 16;

export interface Style {
  fg?: Color;
  /** Left out, the cell keeps the background it has. */
  bg?: Color;
}

interface Format {
  columns: number;
  /** The fewest and most rows a layout has to cope with. */
  rows: [number, number];
}

const FORMATS = {
  horizontal: { columns: 104, rows: [30, 34] },
  vertical: { columns: 48, rows: [44, 52] },
} satisfies Record<string, Format>;

/**
 * The character screen. Chapters draw on a page of one of two formats, centred
 * in however many cells it takes to fill the window.
 */
export class Grid {
  readonly vertical: boolean;
  /** Cells in the whole window. */
  readonly columns: number;
  readonly rows: number;
  /** Cells on the page. */
  readonly width: number;
  readonly height: number;
  readonly cells: Uint8Array;
  readonly #left: number;
  readonly #top: number;
  readonly #lettering: (text: string) => Bitmap;

  constructor(aspect: number, lettering: (text: string) => Bitmap) {
    this.vertical = aspect < 1;
    const { columns, rows } = this.vertical
      ? FORMATS.vertical
      : FORMATS.horizontal;
    const [fewest, most] = rows;
    // A cell is twice as tall as it is wide.
    this.columns = Math.max(columns, Math.ceil(fewest * 2 * aspect));
    this.rows = Math.max(fewest, Math.round(this.columns / aspect / 2));
    this.width = columns;
    this.height = Math.min(this.rows, most);
    this.cells = new Uint8Array(this.columns * this.rows * BYTES);
    this.#left = Math.floor((this.columns - this.width) / 2);
    this.#top = Math.floor((this.rows - this.height) / 2);
    this.#lettering = lettering;
  }

  clear() {
    this.cells.fill(0);
  }

  /** Where a page position falls in the window, 0 to 1 from the top left. */
  locate(x: number, y: number) {
    return {
      x: (x + this.#left) / this.columns,
      y: (y + this.#top) / this.rows,
    };
  }

  put(x: number, y: number, character: string, style: Style = {}) {
    this.#set(x + this.#left, y + this.#top, character, style);
  }

  text(x: number, y: number, text: string, style?: Style) {
    for (let index = 0; index < text.length; index++) {
      this.put(x + index, y, text.charAt(index), style);
    }
  }

  center(y: number, text: string, style?: Style) {
    this.text(Math.floor((this.width - text.length) / 2), y, text, style);
  }

  fill({ x, y, width, height }: Box, character: string, style?: Style) {
    for (let row = 0; row < height; row++) {
      for (let column = 0; column < width; column++) {
        this.put(x + column, y + row, character, style);
      }
    }
  }

  /** Paints the whole window, past the page's edges. */
  backdrop(bg: Color) {
    for (let y = 0; y < this.rows; y++) {
      for (let x = 0; x < this.columns; x++) this.#set(x, y, " ", { bg });
    }
  }

  /** The window's bottom line. */
  status(text: string) {
    const y = this.rows - 1;
    const line = ` ${text}`.padEnd(this.columns);
    const style = { fg: COLOR.black, bg: COLOR.silver };
    for (let x = 0; x < this.columns; x++) {
      this.#set(x, y, line.charAt(x), style);
    }
  }

  box(box: Box, { title, fg = COLOR.white, bg = COLOR.blue }: BoxStyle = {}) {
    const style = { fg, bg };
    const right = box.x + box.width - 1;
    const bottom = box.y + box.height - 1;
    this.fill(box, " ", style);
    for (let x = box.x + 1; x < right; x++) {
      this.put(x, box.y, "═", style);
      this.put(x, bottom, "═", style);
    }
    for (let y = box.y + 1; y < bottom; y++) {
      this.put(box.x, y, "║", style);
      this.put(right, y, "║", style);
    }
    this.put(box.x, box.y, "╔", style);
    this.put(right, box.y, "╗", style);
    this.put(box.x, bottom, "╚", style);
    this.put(right, bottom, "╝", style);
    if (title === undefined) return;
    const label = ` ${title} `;
    const x = box.x + Math.floor((box.width - label.length) / 2);
    this.text(x, box.y, label, { fg: bg, bg: fg });
  }

  /** Lettering five or six rows tall, each cell holding two pixels. */
  lettering(
    x: number | "center",
    y: number,
    text: string,
    fg: Color,
    reveal = 1,
  ) {
    const bitmap = this.#lettering(text);
    const width = bitmap[0]?.length ?? 0;
    const left = x === "center" ? Math.floor((this.width - width) / 2) : x;
    for (let row = 0; row < bitmap.length; row += 2) {
      for (let column = 0; column < width * reveal; column++) {
        const upper = bitmap[row]?.[column];
        const lower = bitmap[row + 1]?.[column];
        if (!upper && !lower) continue;
        const character = upper && lower ? "█" : upper ? "▀" : "▄";
        this.put(left + column, y + row / 2, character, { fg });
      }
    }
  }

  letteringWidth(text: string) {
    return this.#lettering(text)[0]?.length ?? 0;
  }

  #set(x: number, y: number, character: string, { fg, bg }: Style) {
    const column = Math.round(x);
    const row = Math.round(y);
    if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) {
      return;
    }
    // Textures start at the bottom row.
    const index = ((this.rows - 1 - row) * this.columns + column) * BYTES;
    this.cells[index] = glyphIndex(character);
    this.cells[index + 1] = fg ?? COLOR.silver;
    if (bg !== undefined) this.cells[index + 2] = OPAQUE | bg;
  }
}

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BoxStyle extends Style {
  title?: string;
}
