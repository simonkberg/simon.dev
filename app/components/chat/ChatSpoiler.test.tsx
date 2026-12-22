import { describe, expect, it } from "bun:test";

import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ChatSpoiler } from "./ChatSpoiler";

const renderSpoiler = () =>
  render(
    <ChatSpoiler>
      secret <a href="https://simon.dev">link</a>
    </ChatSpoiler>,
  );

describe("ChatSpoiler", () => {
  it("hides its content from focus and assistive tech until revealed", () => {
    renderSpoiler();

    expect(screen.getByRole("button", { name: "Spoiler" })).toBeDefined();
    expect(screen.getByText("link").closest("[inert]")).not.toBeNull();
  });

  it("reveals on click, for good", async () => {
    renderSpoiler();

    await userEvent.click(screen.getByRole("button", { name: "Spoiler" }));

    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("link", { name: "link" })).toBeDefined();
  });

  it("keeps its content mounted as it reveals", async () => {
    renderSpoiler();
    const link = screen.getByText("link");

    await userEvent.click(screen.getByRole("button", { name: "Spoiler" }));

    expect(screen.getByRole("link", { name: "link" })).toBe(link);
  });

  it("only reveals when it's a link's text", () => {
    render(
      <a href="https://simon.dev">
        <ChatSpoiler>secret</ChatSpoiler>
      </a>,
    );

    expect(
      fireEvent.click(screen.getByRole("button", { name: "Spoiler" })),
    ).toBe(false);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it.each(["{Enter}", " "])("reveals on %j", async (key) => {
    renderSpoiler();

    await userEvent.tab();
    const spoiler = document.activeElement;
    await userEvent.keyboard(key);

    expect(screen.queryByRole("button")).toBeNull();
    // Browsers drop focus from an element that stops being focusable; happy-dom doesn't.
    expect(document.activeElement).toBe(spoiler);
    expect(spoiler?.getAttribute("tabindex")).toBe("-1");
  });

  it("ignores other keys", async () => {
    renderSpoiler();

    await userEvent.tab();
    await userEvent.keyboard("a");

    expect(screen.getByRole("button", { name: "Spoiler" })).toBeDefined();
  });
});
