import { afterEach, beforeEach, describe, expect, test, vi } from "bun:test";

import { Player } from "./Player";
import { Renderer } from "./Renderer";
import type { Chapter } from "./Stage";

vi.mock(import("./Renderer"), () => ({ Renderer: vi.fn() as never }));
vi.mock(import("./glyphs"), async (original) => ({
  ...(await original()),
  createLettering: () => () => [[true], [true]],
}));

const renderer = {
  render: vi.fn<Renderer["render"]>(),
  dispose: vi.fn<Renderer["dispose"]>(),
};

const oscillator = {
  type: "",
  frequency: { value: 0 },
  connect: (node: unknown) => node,
  start: vi.fn(),
  stop: vi.fn(),
};
const audio = {
  currentTime: 0,
  state: "running",
  onstatechange: () => {},
  destination: {},
  createOscillator: () => oscillator,
  createGain: () => ({
    gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() },
    connect: vi.fn(),
  }),
  resume: vi.fn<() => Promise<void>>(),
  close: vi.fn(),
};

const onAudible = vi.fn<(audible: boolean) => void>();
const players: Player[] = [];
let frames: FrameRequestCallback[] = [];
let now = 0;
let resized = () => {};
let scrolled = (_isIntersecting: boolean) => {};
const reducedMotion = { matches: false };

const nextFrame = (seconds = 0.05) => {
  now += seconds * 1000;
  for (const frame of frames.splice(0)) frame(now);
};
const lastShot = () => renderer.render.mock.lastCall?.[0];

const chapter = (id: string): Chapter => ({
  id,
  caption: id,
  draw: vi.fn<Chapter["draw"]>((stage) => stage.beepAt(0.01, 440)),
});
const lastTime = ({ draw }: Chapter) => vi.mocked(draw).mock.lastCall?.[0].time;

const size = (host: HTMLElement, clientWidth: number, clientHeight: number) =>
  Object.defineProperties(host, {
    clientWidth: { value: clientWidth, configurable: true },
    clientHeight: { value: clientHeight, configurable: true },
  });

function create(host: HTMLElement, first: Chapter) {
  const player = new Player(host, first, onAudible);
  players.push(player);
  return player;
}

async function start(first = chapter("first")) {
  const host = document.createElement("div");
  size(host, 1000, 600);
  const player = create(host, first);
  const playing = player.play("VT323");
  await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve));
  scrolled(true);
  return { host, player, playing, first };
}

beforeEach(() => {
  frames = [];
  now = 0;
  reducedMotion.matches = false;
  audio.state = "running";
  audio.resume.mockRejectedValue(new Error("interrupted"));
  vi.mocked(Renderer).mockImplementation(function () {
    return renderer as never;
  });
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal("requestAnimationFrame", (frame: FrameRequestCallback) =>
    frames.push(frame),
  );
  vi.stubGlobal("cancelAnimationFrame", () => {
    frames = [];
  });
  vi.stubGlobal("matchMedia", () => reducedMotion);
  vi.stubGlobal("AudioContext", function () {
    return audio;
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(
        callback: (entries: Partial<IntersectionObserverEntry>[]) => void,
      ) {
        scrolled = (isIntersecting) => callback([{ isIntersecting }]);
      }
      observe() {}
      disconnect() {}
    },
  );
  Object.defineProperty(document, "fonts", {
    value: { load: () => Promise.reject(new Error("offline")) },
    configurable: true,
  });
});

afterEach(() => {
  for (const player of players.splice(0)) player.dispose();
  Reflect.deleteProperty(document, "fonts");
  Reflect.deleteProperty(document.documentElement, "clientWidth");
  Reflect.deleteProperty(document.documentElement, "clientHeight");
});

describe("Player", () => {
  test("plays without the font, and never skips ahead after a pause", async () => {
    const { first } = await start();
    nextFrame();
    expect(lastTime(first)).toBeCloseTo(0.05);
    nextFrame(600);
    expect(lastTime(first)).toBeCloseTo(0.15);
  });

  test("leaves its place empty until the first frame is drawn", async () => {
    const { host } = await start();
    expect(host.childElementCount).toBe(0);
    nextFrame();
    expect(host.childElementCount).toBe(1);
  });

  test("starts a new chapter from its beginning, and leaves the same one alone", async () => {
    const { player, first } = await start();
    nextFrame();
    player.show(first);
    nextFrame();
    expect(lastTime(first)).toBeCloseTo(0.1);
    const second = chapter("second");
    player.show(second);
    nextFrame();
    expect(lastTime(second)).toBeCloseTo(0.05);
  });

  test("turns with the screen", async () => {
    const { host } = await start();
    nextFrame();
    expect(lastShot()?.grid.vertical).toBe(false);
    size(host, 400, 800);
    resized();
    nextFrame();
    expect(lastShot()?.grid.vertical).toBe(true);
    size(host, 0, 0);
    resized();
    nextFrame();
    expect(lastShot()?.grid.vertical).toBe(true);
  });

  test("pauses while it is scrolled out of sight", async () => {
    const { first } = await start();
    nextFrame();
    scrolled(false);
    nextFrame();
    expect(renderer.render).toHaveBeenCalledTimes(1);
    scrolled(true);
    nextFrame();
    expect(lastTime(first)).toBeCloseTo(0.1);
  });

  test.each([
    ["its place", () => resized()],
    ["the window", () => window.dispatchEvent(new Event("resize"))],
  ])(
    "draws once more when %s changes size, even out of sight",
    async (_, resize) => {
      const { first } = await start();
      nextFrame();
      scrolled(false);
      resize();
      nextFrame();
      nextFrame();
      expect(renderer.render).toHaveBeenCalledTimes(2);
      expect(lastTime(first)).toBeCloseTo(0.05);
    },
  );

  test("has room to tilt past its place, but never makes it scroll", async () => {
    const { host } = await start();
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(
      new DOMRect(100, 400, 1000, 600),
    );
    vi.spyOn(document.body, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1600, 1200),
    );
    size(document.documentElement, 1600, 900);
    resized();
    nextFrame();
    expect(host.querySelector("canvas")?.style).toMatchObject({
      left: "-100px",
      top: "-276px",
      width: "1376px",
      height: "1076px",
    });
    expect(lastShot()).toMatchObject({ center: [600, 500], size: [1000, 600] });
  });

  test("waits to draw until it has a size", async () => {
    const host = document.createElement("div");
    size(host, 0, 0);
    void create(host, chapter("first")).play("VT323");
    await new Promise((resolve) => setTimeout(resolve));
    scrolled(true);
    nextFrame();
    expect(renderer.render).not.toHaveBeenCalled();
  });

  test("leans after the mouse, but not after a finger", async () => {
    const { host } = await start();
    vi.spyOn(host, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 1000, 600),
    );
    const move = (pointerType: string) => {
      window.dispatchEvent(
        new PointerEvent("pointermove", {
          pointerType,
          clientX: 3000,
          clientY: 0,
        }),
      );
      for (let index = 0; index < 40; index++) nextFrame();
      return lastShot()?.tilt[0] ?? 0;
    };
    expect(Math.abs(move("touch"))).toBeLessThan(0.2);
    const lean = move("mouse");
    expect(lean).toBeGreaterThan(0.8);
    expect(lean).toBeLessThan(1.2);
  });

  test("holds the picture still for reduced motion", async () => {
    reducedMotion.matches = true;
    await start();
    nextFrame();
    const motion = lastShot()?.motion;
    nextFrame();
    expect(lastShot()).toMatchObject({ motion, tilt: [0, 0], power: 1 });
  });

  test("beeps only with the sound on", async () => {
    const { player } = await start();
    nextFrame();
    expect(oscillator.start).not.toHaveBeenCalled();
    player.setSound(true);
    player.show(chapter("second"));
    nextFrame();
    expect(oscillator.start).toHaveBeenCalledTimes(1);
    player.setSound(false);
    expect(audio.close).toHaveBeenCalledTimes(1);
  });

  test("saves no beeps up for the click that allows sound", async () => {
    const { player } = await start();
    audio.state = "suspended";
    player.setSound(true);
    nextFrame();
    expect(oscillator.start).not.toHaveBeenCalled();
    const button = document.createElement("button");
    document.body.append(button);
    const space = { key: " ", bubbles: true };
    button.dispatchEvent(new KeyboardEvent("keydown", space));
    expect(audio.resume).not.toHaveBeenCalled();
    document.body.dispatchEvent(new KeyboardEvent("keydown", space));
    window.dispatchEvent(new Event("click"));
    expect(audio.resume).toHaveBeenCalledTimes(2);
    audio.state = "running";
    window.dispatchEvent(new Event("click"));
    expect(audio.resume).toHaveBeenCalledTimes(2);
    player.show(chapter("second"));
    nextFrame();
    expect(oscillator.start).toHaveBeenCalledTimes(1);
  });

  test("tells when it can be heard, and nothing once it is off", async () => {
    const { player } = await start();
    player.setSound(true);
    expect(onAudible).toHaveBeenLastCalledWith(true);
    audio.state = "suspended";
    audio.onstatechange();
    expect(onAudible).toHaveBeenLastCalledWith(false);
    player.setSound(false);
    audio.onstatechange();
    expect(onAudible).toHaveBeenCalledTimes(2);
  });

  test("stops and cleans up when disposed", async () => {
    const { host, player, playing } = await start();
    nextFrame();
    player.dispose();
    await playing;
    expect(renderer.dispose).toHaveBeenCalled();
    expect(host.childElementCount).toBe(0);
    expect(frames).toEqual([]);
  });

  test("doesn't start once disposed", async () => {
    const player = create(document.createElement("div"), chapter("first"));
    const playing = player.play("VT323");
    player.dispose();
    await playing;
    expect(Renderer).not.toHaveBeenCalled();
  });

  test("fails when the WebGL context is lost", async () => {
    const { host, playing } = await start();
    nextFrame();
    host.querySelector("canvas")?.dispatchEvent(new Event("webglcontextlost"));
    await expect(playing).rejects.toThrow("The WebGL context was lost");
  });

  test("fails when a frame can't be drawn", async () => {
    const { playing } = await start();
    renderer.render.mockImplementation(() => {
      throw new Error("broken");
    });
    nextFrame();
    await expect(playing).rejects.toThrow("broken");
    expect(frames).toEqual([]);
  });
});
