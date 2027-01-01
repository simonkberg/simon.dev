import { describe, expect, test } from "bun:test";

import { readScreen, verticalGrid } from "@/mocks/screen";

import { type Frame, Stage } from "./Stage";

const stageAt = (time: number, frame: Partial<Frame> = {}) =>
  new Stage(verticalGrid(), {
    clock: time,
    time,
    previous: time - 0.1,
    still: false,
    ...frame,
  });

const SPEECH = { text: "I am a cat and I can talk", start: 1 };
const PLACE = { x: 0, bottom: 10, width: 20 };

describe("Stage", () => {
  test("eases progress between its start and end", () => {
    expect(stageAt(1).progress(1, 2)).toBe(0);
    expect(stageAt(2).progress(1, 2)).toBeCloseTo(0.875);
    expect(stageAt(3).progress(1, 2)).toBe(1);
  });

  test("glitches fade out", () => {
    const stage = stageAt(1.25);
    stage.glitchAt(1, 0.8);
    expect(stage.glitch).toBeCloseTo(0.2);
  });

  test("cuts instead of moving for reduced motion, and never glitches", () => {
    const stage = stageAt(1.1, { still: true });
    stage.glitchAt(1, 1);
    expect(stage.progress(1, 2)).toBe(1);
    expect(stage.glitch).toBe(0);
  });

  test("beeps only in the frame that reaches the time", () => {
    const stage = stageAt(2);
    stage.beepAt(1.95, 440);
    stage.beepAt(1.5, 880);
    expect(stage.sounds.map(({ frequency }) => frequency)).toEqual([440]);
  });

  test("types a speech out, wrapped in its box", () => {
    const early = stageAt(1.25);
    expect(early.speech(PLACE, SPEECH).talking).toBe(true);
    expect(readScreen(early.grid).join("\n")).toContain("I am a cat");
    expect(readScreen(early.grid).join("\n")).not.toContain("can talk");

    const late = stageAt(4);
    expect(late.speech(PLACE, SPEECH).talking).toBe(false);
    expect(readScreen(late.grid).slice(6, 10)).toEqual([
      "╔══════ CAT ═══════╗",
      "║ I am a cat and I ║",
      "║ can talk         ║",
      "╚══════════════════╝",
    ]);
  });

  test("shows no box before the speech starts", () => {
    const stage = stageAt(0.5);
    stage.speech(PLACE, SPEECH);
    expect(readScreen(stage.grid).join("")).toBe("");
  });

  test("says the latest line that has started", () => {
    const stage = stageAt(9);
    stage.present([
      { text: "First", start: 1 },
      { text: "Second", start: 5 },
      { text: "Third", start: 20 },
    ]);
    const screen = readScreen(stage.grid).join("\n");
    expect(screen).toContain("Second");
    expect(screen).not.toContain("First");
    expect(stage.scene?.name).toBe("cat");
  });
});
