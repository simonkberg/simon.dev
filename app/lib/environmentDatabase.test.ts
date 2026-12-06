import { describe, expect, it } from "vitest";

import { environmentDatabase } from "./environmentDatabase";

describe("environmentDatabase", () => {
  it.each([
    [
      "a URL without {environment}",
      "libsql://db.turso.io",
      undefined,
      "libsql://db.turso.io",
    ],
    [
      "every {environment} in the URL",
      "libsql://{environment}-{environment}.turso.io",
      "simon.dev-pr-1",
      "libsql://simondev-pr-1-simondev-pr-1.turso.io",
    ],
    ["no environment", "libsql://{environment}.turso.io", undefined, undefined],
    [
      "an environment that names no database",
      "libsql://{environment}.turso.io",
      "..",
      undefined,
    ],
  ])("fills %s", (_, url, environment, expected) => {
    expect(environmentDatabase(url, environment)).toBe(expected);
  });
});
