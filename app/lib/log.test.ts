import { describe, expect, it, vi } from "vitest";

import { log, setLogger } from "./log";

describe("log", () => {
  // vitest.setup.ts spies on every level; restore the ones a test calls.
  it("forwards to the logger set at boot", () => {
    vi.mocked(log.error).mockRestore();
    vi.mocked(log.info).mockRestore();
    const logger = {
      error: vi.fn(),
      warn: vi.fn(),
      info: vi.fn(),
      debug: vi.fn(),
    };
    setLogger(logger);
    const err = new Error("boom");

    log.error({ err }, "Failed");
    log.info("Started");

    expect(logger.error).toHaveBeenCalledWith({ err }, "Failed");
    expect(logger.info).toHaveBeenCalledWith("Started");
  });

  it("prints to the console before a logger is set", () => {
    vi.mocked(log.warn).mockRestore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    log.warn("No logger yet");

    expect(warn).toHaveBeenCalledWith("No logger yet");
  });
});
