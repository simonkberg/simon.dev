import { DAYS, HOURS, hours, night } from "./data";
import { createLettering, SONG_COLORS } from "./glyphs";
import { Grid } from "./Grid";
import { type DataTexture, Renderer } from "./Renderer";
import { type Chapter, type Sound, Stage } from "./Stage";

const MAX_PIXEL_RATIO = 2;
/** Past this the picture gains nothing, and a 5K screen would stutter. */
const MAX_PIXELS = 5_000_000;
const POWER_ON_SECONDS = 0.9;
/** A tab that was away picks up where it left off, not where it would have been. */
const LONGEST_FRAME = 0.1;

const data: Record<string, DataTexture> = {
  year: {
    width: HOURS,
    height: DAYS,
    values: hours.map((plays) => Math.min(255, plays * 11)),
  },
  rings: {
    width: night.order.length,
    height: 1,
    values: night.order.map((song) => (song < 0 ? SONG_COLORS.length : song)),
  },
};

/** Plays chapters on a canvas of its own inside `host`. */
export class Player {
  readonly #host: HTMLElement;
  readonly #canvas = document.createElement("canvas");
  readonly #cleanup = new AbortController();
  readonly #resizes = new ResizeObserver(() => this.#resize());
  readonly #motion = matchMedia("(prefers-reduced-motion: reduce)");
  #chapter: Chapter;
  #clock = 0;
  #started = 0;
  #previous = -1;
  #pointer = { x: 0, y: 0 };
  #tilt = { x: 0, y: 0 };
  #grid: Grid | undefined;
  #lettering: ReturnType<typeof createLettering> | undefined;
  #audio: AudioContext | undefined;
  #frame = 0;

  constructor(host: HTMLElement, chapter: Chapter) {
    this.#host = host;
    this.#chapter = chapter;
    this.#canvas.ariaHidden = "true";
    host.append(this.#canvas);
  }

  /** Rejects when the browser can't draw the show, or stops being able to. */
  async play(fontFamily: string): Promise<void> {
    const { signal } = this.#cleanup;
    // Without the font the show still works, in the browser's own monospace.
    await Promise.allSettled([document.fonts.load(`16px ${fontFamily}`)]);
    if (signal.aborted) return;
    const renderer = new Renderer(this.#canvas, fontFamily, data);
    signal.addEventListener("abort", () => renderer.dispose());
    this.#lettering = createLettering(fontFamily);
    this.#resize();
    this.#resizes.observe(this.#host);
    this.#host.addEventListener(
      "pointermove",
      ({ pointerType, clientX, clientY }) => {
        if (pointerType === "touch") return;
        const { left, top, width, height } = this.#host.getBoundingClientRect();
        this.#pointer = {
          x: ((clientX - left) / width) * 2 - 1,
          y: 1 - ((clientY - top) / height) * 2,
        };
      },
      { signal },
    );

    const { promise, resolve, reject } = Promise.withResolvers<void>();
    signal.addEventListener("abort", () => resolve());
    this.#canvas.addEventListener("webglcontextlost", () =>
      reject(new Error("The WebGL context was lost")),
    );
    let last = performance.now();
    const tick = (now: number) => {
      const seconds = Math.min(LONGEST_FRAME, Math.max(0, now - last) / 1000);
      last = now;
      try {
        this.#draw(renderer, seconds);
        this.#frame = requestAnimationFrame(tick);
      } catch (error) {
        reject(error as Error);
      }
    };
    this.#frame = requestAnimationFrame(tick);
    return promise;
  }

  show(chapter: Chapter) {
    if (chapter === this.#chapter) return;
    this.#chapter = chapter;
    this.#started = this.#clock;
    this.#previous = -1;
  }

  /** Browsers only allow sound that starts from a click. */
  setSound(on: boolean) {
    void this.#audio?.close();
    this.#audio = on ? new AudioContext() : undefined;
    if (on) this.#play({ frequency: 880, seconds: 0.06, volume: 0.02 });
  }

  dispose() {
    cancelAnimationFrame(this.#frame);
    this.#cleanup.abort();
    this.#resizes.disconnect();
    void this.#audio?.close();
    this.#canvas.remove();
  }

  #resize() {
    const { clientWidth, clientHeight } = this.#host;
    if (!this.#lettering || clientWidth === 0 || clientHeight === 0) return;
    const ratio = Math.min(
      MAX_PIXEL_RATIO,
      devicePixelRatio,
      Math.sqrt(MAX_PIXELS / (clientWidth * clientHeight)),
    );
    this.#canvas.width = Math.round(clientWidth * ratio);
    this.#canvas.height = Math.round(clientHeight * ratio);
    this.#grid = new Grid(clientWidth / clientHeight, this.#lettering);
  }

  #draw(renderer: Renderer, seconds: number) {
    const grid = this.#grid;
    if (!grid) return;
    this.#clock += seconds;
    const clock = this.#clock;
    const time = clock - this.#started;
    const still = this.#motion.matches;
    const stage = new Stage(grid, {
      clock,
      time,
      previous: this.#previous,
      still,
    });
    this.#previous = time;
    grid.clear();
    stage.glitchAt(0, 0.6);
    this.#chapter.draw(stage);

    const follow = Math.min(1, seconds * 5);
    const drift = { x: Math.sin(clock * 0.5), y: Math.cos(clock * 0.37) };
    this.#tilt.x += (this.#pointer.x + drift.x * 0.15 - this.#tilt.x) * follow;
    this.#tilt.y += (this.#pointer.y + drift.y * 0.15 - this.#tilt.y) * follow;
    renderer.render({
      grid,
      scene: stage.scene,
      sceneBrightness: stage.sceneBrightness,
      clock,
      motion: stage.motion,
      tilt: still ? [0, 0] : [this.#tilt.x, this.#tilt.y],
      glitch: stage.glitch,
      power: still ? 1 : Math.min(1, clock / POWER_ON_SECONDS),
    });
    stage.sounds.forEach((sound) => this.#play(sound));
  }

  #play({ frequency, seconds, volume }: Sound) {
    const audio = this.#audio;
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = frequency;
    gain.gain.value = volume;
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(audio.currentTime + seconds);
  }
}
