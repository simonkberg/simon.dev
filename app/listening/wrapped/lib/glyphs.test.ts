import { beforeEach, describe, expect, type Mock, test, vi } from "bun:test";

import {
  CHARACTERS,
  COLOR,
  createLettering,
  drawAtlas,
  glyphIndex,
  rgb,
} from "./glyphs";

const INKED_ROWS = [3, 4, 5];
const WIDTH = 9;

const context = {
  fillText: vi.fn(),
  fillRect: vi.fn(),
  measureText: vi.fn(),
  getImageData: vi.fn(),
  save: vi.fn(),
  restore: vi.fn(),
  beginPath: vi.fn(),
  rect: vi.fn(),
  clip: vi.fn(),
};

let getContext: Mock<() => unknown>;

beforeEach(() => {
  context.measureText.mockReturnValue({ width: WIDTH - 1 });
  context.getImageData.mockImplementation(
    (_x: number, _y: number, width: number, height: number) => ({
      data: Uint8Array.from({ length: width * height * 4 }, (_, index) =>
        INKED_ROWS.includes(Math.floor(index / 4 / width)) ? 255 : 0,
      ),
    }),
  );
  getContext = vi.spyOn(
    HTMLCanvasElement.prototype,
    "getContext",
  ) as unknown as Mock<() => unknown>;
  getContext.mockReturnValue(context);
});

const atlasRects = (character: string) => {
  drawAtlas("VT323");
  const index = glyphIndex(character);
  const left = (index % 16) * 32;
  const top = Math.floor(index / 16) * 64;
  return context.fillRect.mock.calls
    .map(([x, y, width, height]) => [x - left, y - top, width, height])
    .filter(([x, y]) => x >= 0 && x < 32 && y >= 0 && y < 64);
};

describe("drawAtlas", () => {
  test("writes letters with the font and draws blocks itself", () => {
    expect(atlasRects("▄")).toEqual([[0, 32, 32, 32]]);
    const written = context.fillText.mock.calls.map(([text]) => text);
    expect(written).toContain("a");
    expect(written).not.toContain("▄");
  });

  test.each([
    [
      "═",
      [
        [0, 36, 32, 4],
        [0, 24, 32, 4],
      ],
    ],
    [
      "╝",
      [
        [0, 36, 24, 4],
        [20, 0, 4, 40],
        [0, 24, 12, 4],
        [8, 0, 4, 28],
      ],
    ],
    [
      "╔",
      [
        [8, 24, 24, 4],
        [8, 24, 4, 40],
        [20, 36, 12, 4],
        [20, 36, 4, 28],
      ],
    ],
  ])("joins %s to its neighbours", (character, rects) => {
    expect(atlasRects(character)).toEqual(rects);
  });

  test("fills the shades a quarter, a half and three quarters", () => {
    expect(atlasRects("▒")).toHaveLength(64);
  });

  test("fails where the browser has no 2D canvas", () => {
    getContext.mockReturnValue(null);
    expect(() => drawAtlas("VT323")).toThrow("Canvas 2D is not available");
  });
});

describe("createLettering", () => {
  test("crops the text to its ink, in an even number of rows", () => {
    const bitmap = createLettering("VT323")("2026");
    const row = (inked: boolean) => Array<boolean>(WIDTH).fill(inked);
    expect(bitmap).toEqual([row(true), row(true), row(true), row(false)]);
  });

  test("draws each text once", () => {
    const lettering = createLettering("VT323");
    expect(lettering("2026")).toBe(lettering("2026"));
    expect(context.getImageData).toHaveBeenCalledTimes(1);
  });
});

test("an unknown character is a question mark", () => {
  expect(CHARACTERS[glyphIndex("猫")]).toBe("?");
});

test("a colour has its channels from 0 to 1", () => {
  expect(rgb(COLOR.yellow)).toEqual([1, 228 / 255, 92 / 255]);
});
