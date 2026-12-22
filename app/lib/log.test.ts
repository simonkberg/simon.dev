// @vitest-environment node

import { describe, expect, it, vi } from "bun:test";
import { stripVTControlCharacters } from "node:util";

import { bridgeConsole, createLogger, type Level, levelFrom, log } from "./log";

function capture(level: Level = "debug", pretty = false) {
  const lines: string[] = [];
  const logger = createLogger({
    level,
    pretty,
    write: (line) => lines.push(line),
  });
  const json = () =>
    lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { logger, lines, json };
}

describe("createLogger", () => {
  it("writes a JSON line with level, time, fields and message", () => {
    const { logger, json } = capture();

    logger.info({ route: "/" }, "Served");
    logger.warn("Slow");

    expect(json()).toEqual([
      { level: "info", time: expect.any(Number), route: "/", msg: "Served" },
      { level: "warn", time: expect.any(Number), msg: "Slow" },
    ]);
  });

  it("drops levels below its own", () => {
    const { logger, json } = capture("warn");

    logger.error("e");
    logger.warn("w");
    logger.info("i");
    logger.debug("d");

    expect(json().map(({ level }) => level)).toEqual(["error", "warn"]);
  });

  it("stamps the epoch time without reading Date.now()", () => {
    const { logger, json } = capture();
    const before = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => {
      throw new Error("Date.now() in a prerender");
    });

    logger.info("in a prerender");

    const time = Number(json()[0]?.["time"]);
    expect(time).toBeGreaterThanOrEqual(before - 1);
    expect(time).toBeLessThan(before + 1000);
  });

  it("serializes errors anywhere in the fields, with their own fields and cause", () => {
    const { logger, json } = capture();
    const cause = new TypeError("fetch failed");
    const err = Object.assign(new SyntaxError("Bad JSON", { cause }), {
      digest: "73",
    });

    logger.error(
      { err, nested: { error: new RangeError("too far") } },
      "Failed",
    );

    expect(json()[0]).toMatchObject({
      err: {
        type: "SyntaxError",
        message: "Bad JSON",
        stack: expect.stringContaining("SyntaxError: Bad JSON"),
        digest: "73",
        cause: { type: "TypeError", message: "fetch failed" },
      },
      nested: { error: { type: "RangeError", message: "too far" } },
    });
  });

  it("keeps an AggregateError's errors", () => {
    const { logger, json } = capture();

    logger.error(
      { err: new AggregateError([new Error("one")], "All failed") },
      "Failed",
    );

    expect(json()[0]).toMatchObject({
      err: {
        type: "AggregateError",
        message: "All failed",
        errors: [{ message: "one" }],
      },
    });
  });

  it("writes bigints as strings and cuts cycles, but keeps shared values", () => {
    const { logger, json } = capture();
    const loop: Record<string, unknown> = { id: 1n };
    loop["self"] = loop;
    const err = new Error("again");
    err.cause = err;
    const shared = { n: 1 };

    logger.info({ loop, err, a: shared, b: shared }, "Odd values");

    expect(json()[0]).toMatchObject({
      loop: { id: "1", self: "[Circular]" },
      err: { message: "again", cause: "[Circular]" },
      a: { n: 1 },
      b: { n: 1 },
    });
  });

  it("keeps its own keys over fields of the same name", () => {
    const { logger, json } = capture();

    logger.warn({ level: 3, time: "then", msg: "theirs", id: 1 }, "ours");

    expect(json()[0]).toEqual({
      level: "warn",
      time: expect.any(Number),
      id: 1,
      msg: "ours",
    });
  });

  it("writes the message alone when the fields can't be written", () => {
    const { logger, json } = capture();
    const fields = {
      get broken() {
        throw new Error("getter");
      },
    };

    logger.error(fields, "Failed");

    expect(json()[0]).toEqual({
      level: "error",
      time: expect.any(Number),
      msg: "Failed",
      logError: "Error: getter",
    });
  });

  it("writes a readable line when pretty", () => {
    const { logger, lines } = capture("debug", true);

    logger.warn("Plain");
    logger.info({ route: "/" }, "Served");

    expect(lines.map(stripVTControlCharacters)).toEqual([
      expect.stringMatching(/^\[\d\d:\d\d:\d\d\.\d{3}\] WARN: Plain$/),
      expect.stringMatching(/^\[[\d:.]+\] INFO: Served \{ route: '\/' \}$/),
    ]);
  });
});

describe("log", () => {
  it("writes JSON lines to stdout at info", () => {
    vi.mocked(log.info).mockRestore();
    vi.mocked(log.debug).mockRestore();
    const write = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    log.info("Started");
    log.debug("Hidden");

    expect(write).toHaveBeenCalledOnce();
    expect(JSON.parse(String(write.mock.calls[0]?.[0]))).toMatchObject({
      level: "info",
      msg: "Started",
    });
  });
});

describe("levelFrom", () => {
  it.each([
    ["warn", false, "warn"],
    [undefined, true, "debug"],
    ["verbose", false, "info"],
  ] as const)(
    "reads LOG_LEVEL %s (dev %s) as %s",
    (configured, isDev, level) => {
      expect(levelFrom(configured, isDev)).toBe(level);
    },
  );
});

function bridged() {
  const { logger, json } = capture();
  const target = {
    error: () => {},
    warn: () => {},
    info: () => {},
    log: () => {},
    debug: () => {},
  } as unknown as Console;
  bridgeConsole(target, logger);
  return { target, json };
}

describe("bridgeConsole", () => {
  it("maps console methods to log levels", () => {
    const { target, json } = bridged();

    target.error("e");
    target.warn("w");
    target.info("i");
    target.log("l");
    target.debug("d");

    expect(json().map(({ level, msg }) => [level, msg])).toEqual([
      ["error", "e"],
      ["warn", "w"],
      ["info", "i"],
      ["info", "l"],
      ["debug", "d"],
    ]);
  });

  it("formats arguments like console does", () => {
    const { target, json } = bridged();

    target.log("use-cache: entry %s", "found", { tags: ["a"] }, 42);
    target.log("value:", undefined);

    expect(json().map(({ msg }) => msg)).toEqual([
      "use-cache: entry found { tags: [ 'a' ] } 42",
      "value: undefined",
    ]);
  });

  it("attaches the first error and prints every error's message", () => {
    const { target, json } = bridged();

    target.error(" ⨯", new Error("one"), new Error("two"));

    expect(json()[0]).toMatchObject({
      msg: "⨯ one two",
      err: { message: "one" },
    });
  });

  it("substitutes the error message into a placeholder", () => {
    const { target, json } = bridged();

    target.error("Request failed: %s", new Error("boom"));

    expect(json()[0]?.["msg"]).toBe("Request failed: boom");
  });

  it("does not parse a leading error message as a template", () => {
    const { target, json } = bridged();

    target.error(new Error("Invalid config: %s"), "server.json");

    expect(json()[0]?.["msg"]).toBe("Invalid config: %s server.json");
  });

  it("logs an empty message for a call without arguments", () => {
    const { target, json } = bridged();

    target.log();

    expect(json()[0]?.["msg"]).toBe("");
  });
});
