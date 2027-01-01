import { beforeEach, describe, expect, test, vi } from "bun:test";

import { act, fireEvent, render, screen } from "@testing-library/react";
import { Activity } from "react";

import { chapters } from "../lib/chapters";
import { Player } from "../lib/Player";
import { Wrapped } from "./Wrapped";

vi.mock(import("../lib/Player"), () => ({ Player: vi.fn() as never }));

vi.mock(import("../assets/font"), () => ({
  vt323: { style: { fontFamily: "VT323" } },
}));

const player = {
  play: vi.fn<Player["play"]>(),
  show: vi.fn<Player["show"]>(),
  setSound: vi.fn<Player["setSound"]>(),
  dispose: vi.fn<Player["dispose"]>(),
};

beforeEach(() => {
  player.play.mockReturnValue(new Promise(() => {}));
  vi.mocked(Player).mockImplementation(function () {
    return player as never;
  });
});

const button = (name: string) => screen.getByRole("button", { name });
const press = (name: string) => fireEvent.click(button(name));
const setAudible = (audible: boolean) =>
  act(() => vi.mocked(Player).mock.lastCall?.[2](audible));
const caption = (index: number) => chapters[index]?.caption ?? "";

describe("Wrapped", () => {
  test("goes through the chapters with the buttons", () => {
    render(<Wrapped />);
    expect(button("Back")).toBeDisabled();
    press("Next");
    expect(player.show).toHaveBeenLastCalledWith(chapters[1]);
    expect(screen.getByText(caption(1))).toBeInTheDocument();
    press("Back");
    expect(player.show).toHaveBeenLastCalledWith(chapters[0]);
  });

  test("goes through them with the keys, ignoring one held down", () => {
    render(<Wrapped />);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight", repeat: true });
    expect(screen.getByText(caption(2))).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText(caption(1))).toBeInTheDocument();
  });

  test("leaves keys that scroll and the browser's shortcuts alone", () => {
    render(<Wrapped />);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
    expect(screen.getByText(caption(0))).toBeInTheDocument();
  });

  test("advances on a tap anywhere on the picture", () => {
    render(<Wrapped />);
    const [host] = vi.mocked(Player).mock.lastCall ?? [];
    if (host) fireEvent.click(host);
    expect(screen.getByText(caption(1))).toBeInTheDocument();
  });

  test("stops Enter from clicking a button over and over", () => {
    render(<Wrapped />);
    const enter = { key: "Enter" };
    expect(fireEvent.keyDown(button("Next"), enter)).toBe(true);
    const held = { ...enter, repeat: true };
    expect(fireEvent.keyDown(button("Next"), held)).toBe(false);
    const tab = { key: "Tab", repeat: true };
    expect(fireEvent.keyDown(button("Next"), tab)).toBe(true);
  });

  test("counts the chapters", () => {
    render(<Wrapped />);
    press("Next");
    expect(screen.getByText(`2/${chapters.length}`)).toBeInTheDocument();
  });

  test("starts over after the last chapter", () => {
    render(<Wrapped />);
    for (let index = 1; index < chapters.length; index++) press("Next");
    press("Again");
    expect(screen.getByText(caption(0))).toBeInTheDocument();
  });

  test("keeps the sound wanted until the browser allows it", () => {
    render(<Wrapped />);
    press("Sound");
    expect(player.setSound).not.toHaveBeenCalledWith(false);
    expect(button("Sound")).toHaveAttribute("aria-pressed", "false");
    setAudible(true);
    setAudible(false);
    expect(button("Sound")).toHaveAttribute("aria-pressed", "false");
  });

  test("starts with the sound on, and turns it off and on", () => {
    render(<Wrapped />);
    expect(player.setSound).toHaveBeenLastCalledWith(true);
    setAudible(true);
    expect(button("Sound")).toHaveAttribute("aria-pressed", "true");
    press("Sound");
    expect(player.setSound).toHaveBeenLastCalledWith(false);
    setAudible(true);
    expect(button("Sound")).toHaveAttribute("aria-pressed", "false");
    press("Sound");
    expect(player.setSound).toHaveBeenLastCalledWith(true);
  });

  test("keeps the sound off when the page is hidden and shown again", () => {
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Wrapped />
      </Activity>
    );
    const { rerender } = render(page("visible"));
    setAudible(true);
    press("Sound");
    rerender(page("hidden"));
    player.setSound.mockClear();
    rerender(page("visible"));
    expect(player.setSound).not.toHaveBeenCalledWith(true);
  });

  test("tells the story in text when it can't be drawn", async () => {
    vi.stubGlobal("reportError", vi.fn());
    player.play.mockRejectedValue(new Error("WebGL 2 is not available"));
    await act(async () => render(<Wrapped />));
    expect(player.dispose).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Sound" })).toBeNull();
    press("Next");
    expect(screen.getByText(caption(1))).toBeVisible();
  });

  test("stops the player when it leaves the page", () => {
    const { unmount } = render(<Wrapped />);
    player.dispose.mockClear();
    unmount();
    expect(player.dispose).toHaveBeenCalledTimes(1);
  });
});
