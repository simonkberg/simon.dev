import { afterAll, afterEach, beforeAll, beforeEach, vi } from "bun:test";

import "@testing-library/jest-dom";
import type { TestingLibraryMatchers } from "@testing-library/jest-dom/matchers";
import { cleanup, configure } from "@testing-library/react";
import type { DetachedWindowAPI } from "happy-dom";

import { resetGlobals } from "@/lib/global";
import { levels, log } from "@/lib/log";
import { mockEnv } from "@/mocks/env";
import { server } from "@/mocks/node";

declare module "bun:test" {
  interface Matchers<T> extends TestingLibraryMatchers<unknown, T> {}
}

Object.assign(process.env, mockEnv);

if ("happyDOM" in globalThis) {
  const { settings } = window["happyDOM"] as DetachedWindowAPI;
  settings.handleDisabledFileLoadingAsSuccess = true;
}

configure({ reactStrictMode: true });

// happy-dom has no popover API: these mark an open popover with an attribute tests can query.
if (
  "HTMLElement" in globalThis &&
  typeof HTMLElement.prototype.showPopover !== "function"
) {
  const setOpen = (element: HTMLElement, open: boolean) => {
    if (!element.hasAttribute("popover")) {
      throw new DOMException("Not a popover", "NotSupportedError");
    }
    element.toggleAttribute("data-popover-open", open);
  };
  HTMLElement.prototype.showPopover = function () {
    setOpen(this, true);
  };
  HTMLElement.prototype.hidePopover = function () {
    setOpen(this, false);
  };
}

vi.mock(import("server-only"), () => ({}));

beforeAll(() => {
  server.enable();
});

beforeEach(() => {
  resetGlobals();
  // Tests assert on log calls through vi.mocked(log.<level>); none should print.
  for (const level of levels) {
    vi.spyOn(log, level).mockImplementation(() => {});
  }
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (typeof window !== "undefined") {
    // Left by preferences and the commands that set them.
    const root = document.documentElement;
    for (const name of root.getAttributeNames()) root.removeAttribute(name);
    // happy-dom keeps a cookie expired by max-age, and matches it by path.
    for (const cookie of document.cookie.split("; ").filter(Boolean)) {
      const expired = `${cookie.split("=")[0]}=; expires=${new Date(0).toUTCString()}`;
      document.cookie = expired;
      document.cookie = `${expired}; path=/`;
    }
    document.head.replaceChildren();
    // Cleared the way another tab would, so stores that cache it start over.
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage"));
  }
  server.resetHandlers();
});

afterAll(() => {
  server.disable();
});
