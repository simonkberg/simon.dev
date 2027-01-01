export const CHARACTERS = [
  ...new Set(
    " !\"#$%&'()*+,-./0123456789:;<=>?@ABCDEFGHIJKLMNOPQRSTUVWXYZ[\\]^_`abcdefghijklmnopqrstuvwxyz{|}~" +
      "åäöÅÄÖéèúüøæÆØíóáñçêïëôö·«°¿¡’…" +
      "─│┌┐└┘═║╔╗╚╝░▒▓█▀▄▌▐▖▗▘▝",
  ),
];
const indexes = new Map(
  CHARACTERS.map((character, index) => [character, index]),
);
const MISSING = indexes.get("?") ?? 0;

export const glyphIndex = (character: string) =>
  indexes.get(character) ?? MISSING;

/** EGA's sixteen colours, nudged towards a warm phosphor. A colour's index is its DOS attribute. */
export const PALETTE = [
  "#05060a",
  "#1b2bd0",
  "#12a150",
  "#16a5b5",
  "#c4212f",
  "#b32bc0",
  "#ff8a2b",
  "#b9bcc4",
  "#4d5262",
  "#5f7cff",
  "#4dff8f",
  "#5cf5ff",
  "#ff5a5f",
  "#ff6bf0",
  "#ffe45c",
  "#fdfdf5",
] as const;

export const COLOR = {
  black: 0,
  blue: 1,
  green: 2,
  teal: 3,
  darkRed: 4,
  purple: 5,
  orange: 6,
  silver: 7,
  grey: 8,
  lightBlue: 9,
  lime: 10,
  cyan: 11,
  red: 12,
  pink: 13,
  yellow: 14,
  white: 15,
} as const;

export type Color = (typeof COLOR)[keyof typeof COLOR];

/** A colour's red, green and blue, 0 to 1. */
export const rgb = (color: Color) =>
  [1, 3, 5].map((at) => parseInt(PALETTE[color].slice(at, at + 2), 16) / 255);

/** The songs of the looping night, in the tunnel and in the list beside it. */
export const SONG_COLORS = [
  COLOR.red,
  COLOR.yellow,
  COLOR.lime,
  COLOR.cyan,
  COLOR.pink,
];

/** What a GPU scene's brightness turns into, dark to light. */
export const RAMP = Int32Array.from(" .·:-=+*oxO#%▒▓█", glyphIndex);

const ATLAS_SIZE = 16;
const CELL_WIDTH = 32;
const CELL_HEIGHT = 64;
const FONT_SIZE = 80;
const BASELINE = 50;

// As fractions of the cell: [x, y, width, height].
type Rect = [number, number, number, number];

const BLOCKS: Record<string, Rect[]> = {
  "█": [[0, 0, 1, 1]],
  "▀": [[0, 0, 1, 0.5]],
  "▄": [[0, 0.5, 1, 0.5]],
  "▌": [[0, 0, 0.5, 1]],
  "▐": [[0.5, 0, 0.5, 1]],
  "▖": [[0, 0.5, 0.5, 0.5]],
  "▗": [[0.5, 0.5, 0.5, 0.5]],
  "▘": [[0, 0, 0.5, 0.5]],
  "▝": [[0.5, 0, 0.5, 0.5]],
};

const SHADES: Record<string, (x: number, y: number) => boolean> = {
  "░": (x, y) => y % 2 === 0 && (x + (y % 4 === 0 ? 0 : 2)) % 4 === 0,
  "▒": (x, y) => (x + y) % 2 === 0,
  "▓": (x, y) => y % 2 !== 0 || (x + (y % 4 === 0 ? 0 : 2)) % 4 !== 0,
};

// The sides each line reaches, and whether it is doubled.
const LINES: Record<string, { sides: string; double?: boolean }> = {
  "─": { sides: "lr" },
  "│": { sides: "ud" },
  "┌": { sides: "rd" },
  "┐": { sides: "ld" },
  "└": { sides: "ru" },
  "┘": { sides: "lu" },
  "═": { sides: "lr", double: true },
  "║": { sides: "ud", double: true },
  "╔": { sides: "rd", double: true },
  "╗": { sides: "ld", double: true },
  "╚": { sides: "ru", double: true },
  "╝": { sides: "lu", double: true },
};

const THICK_X = 1 / 8;
const THICK_Y = 1 / 16;
const GAP_X = 3 / 16;
const GAP_Y = 3 / 32;

function lineRects(sides: string, offset: -1 | 0 | 1): Rect[] {
  // The outer line of a doubled corner runs past the centre, the inner one stops short of it.
  const x = 0.5 + offset * GAP_X * (sides.includes("r") ? 1 : -1);
  const y = 0.5 + offset * GAP_Y * (sides.includes("d") ? 1 : -1);
  const horizontal = y - THICK_Y / 2;
  const vertical = x - THICK_X / 2;
  if (sides === "lr") return [[0, horizontal, 1, THICK_Y]];
  if (sides === "ud") return [[vertical, 0, THICK_X, 1]];
  const rects: Rect[] = [];
  if (sides.includes("l"))
    rects.push([0, horizontal, x + THICK_X / 2, THICK_Y]);
  if (sides.includes("r"))
    rects.push([vertical, horizontal, 1 - vertical, THICK_Y]);
  if (sides.includes("u")) rects.push([vertical, 0, THICK_X, y + THICK_Y / 2]);
  if (sides.includes("d"))
    rects.push([vertical, horizontal, THICK_X, 1 - horizontal]);
  return rects;
}

/** The rectangles of a block or line character, which the font would leave gaps between. */
function shapeOf(character: string): Rect[] | undefined {
  const block = BLOCKS[character];
  if (block) return block;
  const line = LINES[character];
  if (line) {
    return line.double
      ? [...lineRects(line.sides, -1), ...lineRects(line.sides, 1)]
      : lineRects(line.sides, 0);
  }
  const shade = SHADES[character];
  if (!shade) return undefined;
  const dots: Rect[] = [];
  for (let y = 0; y < 16; y++) {
    for (let x = 0; x < 8; x++) {
      if (shade(x, y)) dots.push([x / 8, y / 16, 1 / 8, 1 / 16]);
    }
  }
  return dots;
}

function context2d(width: number, height: number, willReadFrequently = false) {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently });
  if (!context) throw new Error("Canvas 2D is not available");
  context.fillStyle = "#fff";
  return context;
}

/** Every character in a 16 by 16 sheet, white on transparent. */
export function drawAtlas(fontFamily: string): HTMLCanvasElement {
  const context = context2d(CELL_WIDTH * ATLAS_SIZE, CELL_HEIGHT * ATLAS_SIZE);
  context.font = `${FONT_SIZE}px ${fontFamily}`;
  context.textAlign = "center";
  CHARACTERS.forEach((character, index) => {
    const left = (index % ATLAS_SIZE) * CELL_WIDTH;
    const top = Math.floor(index / ATLAS_SIZE) * CELL_HEIGHT;
    const shape = shapeOf(character);
    if (!shape) {
      // Tall accents would otherwise spill into the cell above.
      context.save();
      context.beginPath();
      context.rect(left, top, CELL_WIDTH, CELL_HEIGHT);
      context.clip();
      context.fillText(character, left + CELL_WIDTH / 2, top + BASELINE);
      context.restore();
      return;
    }
    for (const [x, y, width, height] of shape) {
      context.fillRect(
        left + x * CELL_WIDTH,
        top + y * CELL_HEIGHT,
        width * CELL_WIDTH,
        height * CELL_HEIGHT,
      );
    }
  });
  return context.canvas;
}

/** Rows of pixels, an even number of them so that two share a cell. */
export type Bitmap = boolean[][];

const LETTERING_SIZE = 16;
const LETTERING_BASELINE = 12;

/** Draws text at the font's own pixel size, to be set large out of half blocks. */
export function createLettering(fontFamily: string): (text: string) => Bitmap {
  const cache = new Map<string, Bitmap>();
  return (text) => {
    const cached = cache.get(text);
    if (cached) return cached;
    const font = `${LETTERING_SIZE}px ${fontFamily}`;
    const ruler = context2d(1, 1);
    ruler.font = font;
    const width = Math.ceil(ruler.measureText(text).width) + 1;
    const context = context2d(width, LETTERING_SIZE, true);
    context.font = font;
    context.fillText(text, 0, LETTERING_BASELINE);
    const { data } = context.getImageData(0, 0, width, LETTERING_SIZE);
    const rows = Array.from({ length: LETTERING_SIZE }, (_row, y) =>
      Array.from(
        { length: width },
        (_pixel, x) => (data[(y * width + x) * 4 + 3] ?? 0) > 110,
      ),
    );
    const inked = (row: boolean[]) => row.some(Boolean);
    const bitmap = rows.slice(
      rows.findIndex(inked),
      rows.findLastIndex(inked) + 1,
    );
    if (bitmap.length % 2 === 1) bitmap.push(Array<boolean>(width).fill(false));
    cache.set(text, bitmap);
    return bitmap;
  };
}
