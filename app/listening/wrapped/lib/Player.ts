import { createLettering } from "./glyphs";
import { Grid } from "./Grid";
import { Renderer, type Shot } from "./Renderer";
import { type Chapter, type Sound, Stage } from "./Stage";

const MAX_PIXEL_RATIO = 2;
/** For the screen alone: past this the picture gains nothing, and a 5K screen would stutter. */
const MAX_PIXELS = 5_000_000;
/** Room around the screen for its tilt and its light, as a share of its shorter side. */
const REACH = 0.46;
const POWER_ON_SECONDS = 0.9;
/** A tab that was away picks up where it left off, not where it would have been. */
const LONGEST_FRAME = 0.1;

const clamp = (value: number, least: number, most: number) =>
  Math.min(most, Math.max(least, value));

export class Player {
  readonly #host: HTMLElement;
  readonly #canvas = document.createElement("canvas");
  readonly #cleanup = new AbortController();
  readonly #resizes = new ResizeObserver(() => {
    this.#resized = true;
  });
  readonly #scrolls = new IntersectionObserver((entries) => {
    this.#visible = entries.at(-1)?.isIntersecting ?? false;
  });
  readonly #motion = matchMedia("(prefers-reduced-motion: reduce)");
  readonly #onAudible: (audible: boolean) => void;
  #chapter: Chapter;
  /** The next frame resizes and draws in one go, as a new size empties the canvas. */
  #resized = true;
  #visible = false;
  #clock = 0;
  #started = 0;
  #previous = -1;
  #pointer = { x: 0, y: 0 };
  #tilt = { x: 0, y: 0 };
  #grid: Grid | undefined;
  #placement: Pick<Shot, "center" | "size"> | undefined;
  #lettering: ReturnType<typeof createLettering> | undefined;
  #audio: AudioContext | undefined;
  #frame = 0;

  constructor(
    host: HTMLElement,
    chapter: Chapter,
    onAudible: (audible: boolean) => void,
  ) {
    this.#host = host;
    this.#onAudible = onAudible;
    this.#chapter = chapter;
    this.#canvas.ariaHidden = "true";
  }

  /** Rejects when the browser can't draw the show, or stops being able to. */
  async play(fontFamily: string): Promise<void> {
    const { signal } = this.#cleanup;
    // Until the first click or key press on the page, browsers keep it silent.
    const unlock = () => {
      if (this.#audio?.state === "running") return;
      // An interrupted one can refuse, and then the next click tries again.
      this.#audio?.resume().catch(() => {});
    };
    window.addEventListener("click", unlock, { signal });
    window.addEventListener(
      "keydown",
      ({ key, target }) => {
        // A button's click follows later, and the sound button's would switch off what this unlocked.
        if (key === " " && target instanceof HTMLButtonElement) return;
        unlock();
      },
      { signal },
    );
    // Without the font the show still works, in the browser's own monospace.
    await Promise.allSettled([document.fonts.load(`16px ${fontFamily}`)]);
    if (signal.aborted) return;
    const renderer = new Renderer(this.#canvas, fontFamily);
    signal.addEventListener("abort", () => renderer.dispose());
    this.#lettering = createLettering(fontFamily);
    this.#resizes.observe(this.#host);
    this.#resizes.observe(document.body);
    this.#scrolls.observe(this.#host);
    window.addEventListener(
      "resize",
      () => {
        this.#resized = true;
      },
      { signal },
    );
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
        const resized = this.#resized;
        if (resized) this.#resize();
        if (this.#visible) this.#draw(renderer, seconds);
        else if (resized) this.#draw(renderer, 0);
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

  setSound(on: boolean) {
    void this.#audio?.close();
    this.#audio = undefined;
    if (!on) return;
    const audio = new AudioContext();
    const report = () => {
      if (audio === this.#audio) this.#onAudible(audio.state === "running");
    };
    audio.onstatechange = report;
    this.#audio = audio;
    report();
  }

  dispose() {
    cancelAnimationFrame(this.#frame);
    this.#cleanup.abort();
    this.#resizes.disconnect();
    this.#scrolls.disconnect();
    this.setSound(false);
    this.#canvas.remove();
  }

  /** The canvas goes past the host so that nothing is cut off, but never makes the page scroll. */
  #resize() {
    this.#resized = false;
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
    this.#canvas.width = Math.round(fullWidth * ratio);
    this.#canvas.height = Math.round(fullHeight * ratio);
    Object.assign(this.#canvas.style, {
      left: `${-before}px`,
      top: `${-reach}px`,
      width: `${fullWidth}px`,
      height: `${fullHeight}px`,
    });
    this.#placement = {
      center: [(before + width / 2) * ratio, (below + height / 2) * ratio],
      size: [width * ratio, height * ratio],
    };
    this.#grid = new Grid(width / height, this.#lettering);
  }

  #draw(renderer: Renderer, seconds: number) {
    const grid = this.#grid;
    const placement = this.#placement;
    if (!grid || !placement) return;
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
      clock,
      motion: stage.motion,
      tilt: still ? [0, 0] : [this.#tilt.x, this.#tilt.y],
      glitch: stage.glitch,
      power: still ? 1 : Math.min(1, clock / POWER_ON_SECONDS),
    });
    // The page draws a dark screen in its place for as long as the host is empty.
    if (!this.#canvas.parentNode) this.#host.append(this.#canvas);
    // A suspended context would save them all up, and play them at once.
    if (this.#audio?.state !== "running") return;
    stage.sounds.forEach((sound) => this.#play(sound));
  }

  #play({ frequency, seconds, volume }: Sound) {
    const audio = this.#audio;
    if (!audio) return;
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.type = "square";
    oscillator.frequency.value = frequency;
    const end = audio.currentTime + seconds;
    gain.gain.setValueAtTime(volume, audio.currentTime);
    gain.gain.linearRampToValueAtTime(0, end);
    oscillator.connect(gain).connect(audio.destination);
    oscillator.start();
    oscillator.stop(end);
  }
}
