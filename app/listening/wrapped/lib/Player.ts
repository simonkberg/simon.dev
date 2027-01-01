import { createLettering } from "./glyphs";
import { Grid } from "./Grid";
import { Renderer, type Shot } from "./Renderer";
import { type Chapter, type Sound, Stage } from "./Stage";

const MAX_PIXEL_RATIO = 2;
/** For the screen alone: past this the picture gains nothing, and a 5K screen would stutter. */
const MAX_PIXELS = 5_000_000;
/** How far the light goes past the screen, as a share of its shorter side. */
const REACH = 0.5;
const POWER_ON_SECONDS = 0.9;
/** A tab that was away picks up where it left off, not where it would have been. */
const LONGEST_FRAME = 0.1;

const clamp = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value));

export class Player {
  readonly #host: HTMLElement;
  readonly #canvas = document.createElement("canvas");
  readonly #cleanup = new AbortController();
  readonly #resizes = new ResizeObserver(() => this.#resize());
  readonly #scrolls = new IntersectionObserver((entries) => {
    this.#visible = entries.at(-1)?.isIntersecting ?? false;
  });
  readonly #motion = matchMedia("(prefers-reduced-motion: reduce)");
  #chapter: Chapter;
  #renderer: Renderer | undefined;
  #visible = false;
  #clock = 0;
  #started = 0;
  #previous = -1;
  #pointer = { x: 0, y: 0 };
  #tilt = { x: 0, y: 0 };
  #grid: Grid | undefined;
  #placement: Pick<Shot, "center" | "size" | "reach"> | undefined;
  #lettering: ReturnType<typeof createLettering> | undefined;
  #audio: AudioContext | undefined;
  #frame = 0;

  constructor(host: HTMLElement, chapter: Chapter) {
    this.#host = host;
    this.#chapter = chapter;
    this.#canvas.ariaHidden = "true";
  }

  /** Rejects when the browser can't draw the show, or stops being able to. */
  async play(fontFamily: string): Promise<void> {
    const { signal } = this.#cleanup;
    // Without the font the show still works, in the browser's own monospace.
    await Promise.allSettled([document.fonts.load(`16px ${fontFamily}`)]);
    if (signal.aborted) return;
    const renderer = new Renderer(this.#canvas, fontFamily);
    signal.addEventListener("abort", () => renderer.dispose());
    this.#renderer = renderer;
    this.#lettering = createLettering(fontFamily);
    this.#resize();
    this.#resizes.observe(this.#host);
    this.#resizes.observe(document.body);
    this.#scrolls.observe(this.#host);
    window.addEventListener("resize", () => this.#resize(), { signal });
    window.addEventListener(
      "pointermove",
      ({ pointerType, clientX, clientY }) => {
        if (pointerType === "touch") return;
        const { left, top, width, height } = this.#host.getBoundingClientRect();
        this.#pointer = {
          x: clamp(((clientX - left) / width) * 2 - 1, -1, 1),
          y: clamp(1 - ((clientY - top) / height) * 2, -1, 1),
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
        if (this.#visible) this.#draw(seconds);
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
    this.#scrolls.disconnect();
    void this.#audio?.close();
    this.#canvas.remove();
  }

  /** The canvas goes past the host as far as the light does, but never makes the page scroll. */
  #resize() {
    const { clientWidth: width, clientHeight: height } = this.#host;
    if (!this.#lettering || width === 0 || height === 0) return;
    const { left, right, bottom } = this.#host.getBoundingClientRect();
    const view = document.documentElement;
    const body = document.body.getBoundingClientRect();
    const pageBottom = Math.max(body.bottom, view.clientHeight - scrollY);
    const reach = Math.min(width, height) * REACH;
    const before = clamp(left, 0, reach);
    const after = clamp(view.clientWidth - right, 0, reach);
    const below = clamp(pageBottom - bottom, 0, reach);
    const fullWidth = before + width + after;
    const fullHeight = reach + height + below;
    const ratio = Math.min(
      MAX_PIXEL_RATIO,
      devicePixelRatio,
      Math.sqrt(MAX_PIXELS / (width * height)),
    );
    const pixelWidth = Math.round(fullWidth * ratio);
    const pixelHeight = Math.round(fullHeight * ratio);
    Object.assign(this.#canvas.style, {
      left: `${-before}px`,
      top: `${-reach}px`,
      width: `${fullWidth}px`,
      height: `${fullHeight}px`,
    });
    this.#placement = {
      center: [(before + width / 2) * ratio, (below + height / 2) * ratio],
      size: [width * ratio, height * ratio],
      reach: reach * ratio,
    };
    this.#grid = new Grid(width / height, this.#lettering);
    const { width: oldWidth, height: oldHeight } = this.#canvas;
    if (pixelWidth === oldWidth && pixelHeight === oldHeight) return;
    this.#canvas.width = pixelWidth;
    this.#canvas.height = pixelHeight;
    // A new size empties the canvas, and out of sight no frame would fill it again.
    if (this.#canvas.parentNode) this.#draw(0);
  }

  #draw(seconds: number) {
    const renderer = this.#renderer;
    const grid = this.#grid;
    const placement = this.#placement;
    if (!renderer || !grid || !placement) return;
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
      ...placement,
      grid,
      cat: stage.cat,
      catBrightness: stage.catBrightness,
      clock,
      motion: stage.motion,
      tilt: still ? [0, 0] : [this.#tilt.x, this.#tilt.y],
      glitch: stage.glitch,
      power: still ? 1 : Math.min(1, clock / POWER_ON_SECONDS),
    });
    // The page draws a dark screen in its place for as long as the host is empty.
    if (!this.#canvas.parentNode) this.#host.append(this.#canvas);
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
