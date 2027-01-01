import { COLOR } from "./glyphs";
import { type Box, Grid } from "./Grid";
import type { Scene } from "./Renderer";
import { wrap } from "./text";

const CHARACTERS_PER_SECOND = 42;
const GLITCH_SECONDS = 0.5;
/** The moment every moving part is frozen at for reduced motion, a good one for the cat. */
const FROZEN_AT = 10;

/** The share of the picture's height the cat's head fills at a zoom of 1. */
const CAT_HEIGHT = 0.8;

export interface Sound {
  frequency: number;
  seconds: number;
  volume: number;
}

export type Mood = "calm" | "hearts" | "dizzy";

interface Speech {
  text: string;
  /** When the cat starts talking, in seconds into the chapter. */
  start: number;
}

interface CatOptions {
  /** The middle of its head, and how many rows it is tall. */
  x: number;
  y: number;
  rows: number;
  talking?: boolean;
  mood?: Mood;
}

export interface Chapter {
  id: string;
  /** The chapter in words, for screen readers and for when WebGL is missing. */
  caption: string;
  /** Draws one frame from scratch, going only by the stage's time. */
  draw: (stage: Stage) => void;
}

export interface Frame {
  /** Seconds since the monitor was switched on. */
  clock: number;
  /** Seconds into the chapter. */
  time: number;
  /** The chapter's time a frame ago. */
  previous: number;
  /** The viewer prefers reduced motion: changes are cuts, and nothing glitches. */
  still: boolean;
}

/** What a chapter draws a frame with. */
export class Stage {
  readonly grid: Grid;
  readonly clock: number;
  /** The clock for decoration, which stands still for reduced motion. */
  readonly motion: number;
  readonly time: number;
  readonly still: boolean;
  readonly sounds: Sound[] = [];
  scene: Scene | undefined;
  sceneBrightness = 1;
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

  /** 0 to 1 from `start` and over `seconds`, slowing down towards the end. */
  progress(start: number, seconds: number) {
    const linear = (this.time - start) / seconds;
    if (linear <= 0) return 0;
    if (linear >= 1 || this.still) return 1;
    return 1 - (1 - linear) ** 3;
  }

  /** Counts from `start` at a steady rate until `total`. */
  count(start: number, perSecond: number, total: number) {
    if (this.still) return total;
    return Math.min(total, Math.max(0, this.time - start) * perSecond);
  }

  /** When something that takes `seconds` from `start` has finished. */
  after(start: number, seconds: number) {
    return this.still ? start : start + seconds;
  }

  /** True in the one frame that reaches this time. */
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

  cat({ x, y, rows, talking = false, mood = "calm" }: CatOptions) {
    const { grid, motion } = this;
    const place = grid.locate(x, y);
    const aspect = grid.columns / (grid.rows * 2);
    const mouth = Math.abs(Math.sin(motion * 13) * Math.sin(motion * 7.3));
    this.scene = {
      name: "cat",
      uniforms: {
        center: [(place.x * 2 - 1) * aspect, 1 - place.y * 2],
        zoom: (CAT_HEIGHT * grid.rows) / rows,
        talking: talking && !this.still ? 0.35 + 0.65 * mouth : 0,
        blink: (motion * 0.19) % 1 < 0.025 ? 1 : 0,
        hearts: mood === "hearts" ? 1 : 0,
        dizzy: mood === "dizzy" ? 1 : 0,
      },
    };
  }

  /** A box the cat's words are typed into, growing up from `bottom`. Nothing shows before they start. */
  speech(
    { x, bottom, width }: { x: number; bottom: number; width: number },
    { text, start }: Speech,
  ) {
    if (this.time < start) return { talking: false };
    const lines = wrap(text, width - 4);
    const spoken = (time: number) =>
      this.still
        ? text.length
        : Math.floor((time - start) * CHARACTERS_PER_SECOND);
    const shown = spoken(this.time);
    const box = {
      x,
      y: bottom - lines.length - 2,
      width,
      height: lines.length + 2,
    };
    this.grid.box(box, { title: "CAT", fg: COLOR.orange, bg: COLOR.black });
    let left = shown;
    lines.forEach((line, index) => {
      const typed = line.slice(0, Math.max(0, left));
      const style = { fg: COLOR.white, bg: COLOR.black };
      this.grid.text(x + 2, box.y + 1 + index, typed, style);
      left -= line.length + 1;
    });
    const talking = shown < text.length;
    if (talking && shown % 2 === 0 && shown !== spoken(this.#previous)) {
      this.beep(300 + ((shown * 97) % 260), 0.025, 0.012);
    }
    return { talking };
  }

  /** A speech with no cat in view, in the corner. */
  aside(speech: Speech, bottom = this.grid.height - 2) {
    const width = Math.min(46, this.grid.width - 2);
    this.speech({ x: this.grid.width - width - 1, bottom, width }, speech);
  }

  /**
   * The usual layout: content on the left and the cat on the right, or on a
   * vertical screen the content above and the cat below. Draws the cat, saying
   * the latest of the lines that has started, and returns the content's box.
   */
  present(
    speeches: Speech[],
    { mood, contentWidth = 60 }: { mood?: Mood; contentWidth?: number } = {},
  ): Box {
    const { grid } = this;
    const line =
      speeches.findLast(({ start }) => start <= this.time) ?? speeches[0];
    if (!line) throw new Error("The cat has nothing to say");
    const bottom = grid.height - 2;
    if (grid.vertical) {
      const width = grid.width - 2;
      const { talking } = this.speech({ x: 1, bottom, width }, line);
      this.cat({ x: grid.width / 2, y: bottom - 12, rows: 11, talking, mood });
      return { x: 1, y: 1, width, height: grid.height - 20 };
    }
    const x = contentWidth + 3;
    const width = grid.width - x - 2;
    const rows = Math.min(15, Math.floor(width * 0.4));
    const { talking } = this.speech({ x, bottom, width }, line);
    this.cat({ x: x + width / 2, y: 10, rows, talking, mood });
    return { x: 2, y: 1, width: contentWidth, height: grid.height - 3 };
  }
}
