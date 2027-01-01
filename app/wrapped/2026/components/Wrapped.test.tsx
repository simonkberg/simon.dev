import { beforeEach, describe, expect, test, vi } from "bun:test";

import { act, fireEvent, render, screen } from "@testing-library/react";
import { Activity } from "react";

import { chapters, FAKE_ENDING } from "../lib/chapters";
import { Player } from "../lib/Player";
import { Wrapped } from "./Wrapped";

vi.mock(import("../lib/Player"), () => ({ Player: vi.fn() as never }));

vi.mock(import("../assets/font"), () => ({
  vt323: { className: "vt323", style: { fontFamily: "VT323" } },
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
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowRight", repeat: true });
    expect(screen.getByText(caption(2))).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText(caption(1))).toBeInTheDocument();
  });

  test("leaves other keys and the browser's shortcuts alone", () => {
    render(<Wrapped />);
    fireEvent.keyDown(window, { key: "a" });
    fireEvent.keyDown(window, { key: "ArrowRight", altKey: true });
    fireEvent.keyDown(window, { key: " ", shiftKey: true });
    expect(screen.getByText(caption(0))).toBeInTheDocument();
  });

  test("advances on a tap anywhere on the picture", () => {
    render(<Wrapped />);
    const [host] = vi.mocked(Player).mock.lastCall ?? [];
    if (host) fireEvent.click(host);
    expect(screen.getByText(caption(1))).toBeInTheDocument();
  });

  test("leaves space to the button that has focus", () => {
    render(<Wrapped />);
    fireEvent.keyDown(button("Sound"), { key: " " });
    expect(screen.getByText(caption(0))).toBeInTheDocument();
  });

  test("stops Enter from clicking a button over and over", () => {
    render(<Wrapped />);
    const enter = { key: "Enter" };
    expect(fireEvent.keyDown(button("Next"), enter)).toBe(true);
    const held = { ...enter, shiftKey: true, repeat: true };
    expect(fireEvent.keyDown(button("Next"), held)).toBe(false);
  });

  test("doesn't count December until the fake ending has passed", () => {
    render(<Wrapped />);
    for (let index = 0; index < FAKE_ENDING; index++) press("Next");
    expect(screen.getByText("9/9")).toBeInTheDocument();
    press("Next");
    expect(screen.getByText("10/13")).toBeInTheDocument();
  });

  test("starts over after the last chapter", () => {
    render(<Wrapped />);
    for (let index = 1; index < chapters.length; index++) press("Next");
    press("Again");
    expect(screen.getByText(caption(0))).toBeInTheDocument();
  });

  test("turns the sound on and off", () => {
    render(<Wrapped />);
    press("Sound");
    expect(player.setSound).toHaveBeenLastCalledWith(true);
    expect(button("Sound")).toHaveAttribute("aria-pressed", "true");
    press("Sound");
    expect(player.setSound).toHaveBeenLastCalledWith(false);
  });

  test("keeps the sound on when the page is hidden and shown again", () => {
    const page = (mode: "visible" | "hidden") => (
      <Activity mode={mode}>
        <Wrapped />
      </Activity>
    );
    const { rerender } = render(page("visible"));
    press("Sound");
    rerender(page("hidden"));
    player.setSound.mockClear();
    rerender(page("visible"));
    expect(player.setSound).toHaveBeenLastCalledWith(true);
  });

  test("tells the story in text when it can't be drawn", async () => {
    vi.stubGlobal("reportError", vi.fn());
    player.play.mockRejectedValue(new Error("WebGL 2 is not available"));
    await act(async () => render(<Wrapped />));
    expect(player.dispose).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Sound" })).toBeNull();
    const text = screen.getByText(caption(0));
    Object.defineProperty(text, "clientHeight", { value: 100 });
    const scrollBy = vi.spyOn(text, "scrollBy").mockReturnValue();
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "PageUp" });
    expect(scrollBy).toHaveBeenCalledWith({ top: 90 });
    expect(scrollBy).toHaveBeenLastCalledWith({ top: -90 });
    text.scrollTop = 50;
    press("Next");
    expect(screen.getByText(caption(1))).toBeVisible();
    expect(text.scrollTop).toBe(0);
  });

  test("stops the player when it leaves the page", () => {
    const { unmount } = render(<Wrapped />);
    player.dispose.mockClear();
    unmount();
    expect(player.dispose).toHaveBeenCalledTimes(1);
  });
});
