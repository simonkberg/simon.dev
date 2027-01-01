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

const LINES = [
  { text: "I am a cat and I can talk, all night if you let me", start: 1 },
  { text: "And then some more", start: 5 },
];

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

  test("plays a higher note for what stands higher", () => {
    const stage = stageAt(2);
    stage.noteAt(1.95, 0);
    stage.noteAt(1.95, 1);
    expect(stage.sounds.map(({ frequency }) => frequency)).toEqual([262, 1048]);
  });

  test("plays a note only in the frames that take a step", () => {
    const sounds = (time: number) => {
      const stage = stageAt(time);
      stage.steps(1, 2, 4);
      return stage.sounds.length;
    };
    expect([0.9, 1.15, 1.25, 2.95].map(sounds)).toEqual([0, 1, 0, 0]);
  });

  test("types the cat's lines one under the other, and keeps them", () => {
    const early = stageAt(1.25);
    early.present(LINES);
    expect(early.cat?.talking).toBeGreaterThan(0);
    const typing = readScreen(early.grid);
    expect(typing.join("\n")).toContain("I am a cat");
    expect(typing.join("\n")).not.toContain("can talk");

    const late = stageAt(9);
    late.present(LINES);
    expect(late.cat?.talking).toBe(0);
    const typed = readScreen(late.grid);
    const top = typed.findIndex((line) => line.includes(" CAT "));
    expect(typed.slice(top + 1, top + 5).map((line) => line.trim())).toEqual([
      "║ I am a cat and I can talk, all night if    ║",
      "║ you let me                                 ║",
      "║                                            ║",
      "║ And then some more                         ║",
    ]);
    expect(typing.findIndex((line) => line.includes(" CAT "))).toBe(top);
  });

  test("shows no box before the cat speaks", () => {
    const stage = stageAt(0.5);
    stage.present(LINES);
    expect(readScreen(stage.grid).join("")).toBe("");
    expect(stage.cat).toBeDefined();
  });
});
