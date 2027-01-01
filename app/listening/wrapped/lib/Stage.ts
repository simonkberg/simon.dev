import { sum } from "./data";
import { COLOR } from "./glyphs";
import type { Box, Grid } from "./Grid";
import type { CatUniforms } from "./Renderer";
import { wrap } from "./text";

const CHARACTERS_PER_SECOND = 42;
const GLITCH_SECONDS = 0.5;
const LOWEST_NOTE = 262;
/** A pentatonic scale, in semitones: any of its notes sound fine after each other. */
const SCALE = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
/** The moment every moving part is frozen at for reduced motion, a good one for the cat. */
const FROZEN_AT = 10;

/** The share of the picture's height the cat's head fills at a zoom of 1. */
const CAT_HEIGHT = 0.8;
/** What a vertical screen has for the content, above the cat. */
const CONTENT_ROWS = 24;

export interface Sound {
  frequency: number;
  seconds: number;
  volume: number;
}

export type Mood = "calm" | "hearts" | "dizzy";

export interface Line {
  text: string;
  start: number;
}

interface PresentOptions {
  mood?: Mood;
  contentWidth?: number;
}

export interface Chapter {
  id: string;
  /** The chapter in words, for screen readers and for when WebGL is missing. */
  caption: string;
  /** Draws one frame from scratch, going only by the stage's time. */
  draw: (stage: Stage) => void;
}

export interface Frame {
  clock: number;
  time: number;
  previous: number;
  /** The viewer prefers reduced motion: changes are cuts, and nothing glitches. */
  still: boolean;
}

export class Stage {
  readonly grid: Grid;
  readonly clock: number;
  readonly motion: number;
  readonly time: number;
  readonly still: boolean;
  readonly sounds: Sound[] = [];
  cat: CatUniforms | undefined;
  catBrightness = 1;
  glitch = 0;
  readonly #previous: number;

  constructor(grid: Grid, { clock, time, previous, still }: Frame) {
    this.grid = grid;
    this.clock = clock;
    this.motion = still ? FROZEN_AT : clock;
    this.time = time;
    this.still = still;
    this.#previous = previous;
  }

  progress(start: number, seconds: number, time = this.time) {
    const linear = (time - start) / seconds;
    if (linear <= 0) return 0;
    if (linear >= 1 || this.still) return 1;
    return 1 - (1 - linear) ** 3;
  }

  /** Progress in whole steps, with a rising note for each. */
  steps(start: number, seconds: number, total: number) {
    const taken = (time: number) =>
      Math.round(this.progress(start, seconds, time) * total);
    const now = taken(this.time);
    if (now > taken(this.#previous)) this.#note(now / total);
    return now;
  }

  count(start: number, perSecond: number, total: number) {
    if (this.still) return total;
    return Math.min(total, Math.max(0, this.time - start) * perSecond);
  }

  after(start: number, seconds: number) {
    return this.still ? start : start + seconds;
  }

  reached(when: number) {
    return this.#previous < when && this.time >= when;
  }

  glitchAt(when: number, strength: number) {
    const elapsed = this.time - when;
    if (this.still || elapsed < 0 || elapsed > GLITCH_SECONDS) return;
    const left = (1 - elapsed / GLITCH_SECONDS) ** 2;
    this.glitch = Math.max(this.glitch, strength * left);
  }

  beep(frequency: number, seconds = 0.03, volume = 0.02) {
    this.sounds.push({ frequency, seconds, volume });
  }

  beepAt(when: number, frequency: number, seconds?: number, volume?: number) {
    if (this.reached(when)) this.beep(frequency, seconds, volume);
  }

  /** A quiet note for something that appears, from 0, the lowest, to 1. */
  noteAt(when: number, height: number) {
    if (this.reached(when)) this.#note(height);
  }

  /** Two notes up, for the moment a page makes its point. */
  chimeAt(when: number) {
    this.noteAt(when, 0.7);
    this.noteAt(when + 0.1, 1);
  }

  #note(height: number) {
    const semitones = SCALE[Math.round(height * (SCALE.length - 1))] ?? 0;
    this.beep(LOWEST_NOTE * 2 ** (semitones / 12), 0.07, 0.01);
  }

  /**
   * The usual layout: content on the left and the cat on the right, or on a
   * vertical screen the content above and the cat below. The cat's lines are
   * typed one under the other and stay, in a box that has room for them all from
   * the start. Returns the content's box.
   */
  present(
    lines: Line[],
    { mood = "calm", contentWidth = 60 }: PresentOptions = {},
  ): Box {
    const { grid } = this;
    const bottom = grid.height - 2;
    const content = grid.vertical
      ? { x: 1, y: 1, width: grid.width - 2, height: CONTENT_ROWS }
      : { x: 2, y: 1, width: contentWidth, height: grid.height - 3 };
    const x = grid.vertical ? 1 : contentWidth + 3;
    const width = grid.width - x - (grid.vertical ? 1 : 2);
    const { top, talking } = this.#speech({ x, bottom, width }, lines);
    const ceiling = grid.vertical ? content.y + content.height : 1;
    const room = top - ceiling;
    const rows = Math.min(15, room, Math.floor(width * 0.4));
    const center = grid.locate(x + width / 2, ceiling + room / 2);
    this.cat = this.#pose(center, { rows, talking, mood });
    return content;
  }

  #speech(
    { x, bottom, width }: { x: number; bottom: number; width: number },
    lines: Line[],
  ) {
    const paragraphs = lines.map(({ text, start }) => ({
      start,
      length: text.length,
      rows: wrap(text, width - 4),
    }));
    const height =
      sum(paragraphs.map(({ rows }) => rows.length)) + lines.length + 1;
    const top = bottom - height;
    let talking = false;
    if (this.time < (lines[0]?.start ?? 0)) return { top, talking };
    const box = { x, y: top, width, height };
    this.grid.box(box, { title: "CAT", fg: COLOR.orange, bg: COLOR.black });
    let y = top + 1;
    for (const { start, length, rows } of paragraphs) {
      const spoken = (time: number) =>
        this.still && time >= start
          ? length
          : Math.max(0, Math.floor((time - start) * CHARACTERS_PER_SECOND));
      const shown = spoken(this.time);
      let left = shown;
      for (const row of rows) {
        const typed = row.slice(0, Math.max(0, left));
        const style = { fg: COLOR.white, bg: COLOR.black };
        this.grid.text(x + 2, y, typed, style);
        left -= row.length + 1;
        y += 1;
      }
      y += 1;
      if (shown === 0 || shown >= length) continue;
      talking = true;
      if (shown % 2 === 0 && shown !== spoken(this.#previous)) {
        this.beep(300 + ((shown * 97) % 260), 0.025, 0.012);
      }
    }
    return { top, talking };
  }

  #pose(
    center: { x: number; y: number },
    { rows, talking, mood }: { rows: number; talking: boolean; mood: Mood },
  ): CatUniforms {
    const { grid, motion } = this;
    const aspect = grid.columns / (grid.rows * 2);
    const mouth = Math.abs(Math.sin(motion * 13) * Math.sin(motion * 7.3));
    return {
      center: [(center.x * 2 - 1) * aspect, 1 - center.y * 2],
      zoom: (CAT_HEIGHT * grid.rows) / rows,
      talking: talking && !this.still ? 0.35 + 0.65 * mouth : 0,
      blink: (motion * 0.19) % 1 < 0.025 ? 1 : 0,
      hearts: mood === "hearts" ? 1 : 0,
      dizzy: mood === "dizzy" ? 1 : 0,
    };
  }
}
