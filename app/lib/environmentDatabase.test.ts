import { describe, expect, it } from "bun:test";

import { environmentDatabase } from "./environmentDatabase";

describe("environmentDatabase", () => {
  it.each([
    [
      "a URL without {environment}",
      "postgresql://localhost/db",
      undefined,
      "postgresql://localhost/db",
    ],
    [
      "every {environment} in the URL",
      "postgresql://{environment}/{environment}",
      "simon.dev-pr-1",
      "postgresql://simondev-pr-1/simondev-pr-1",
    ],
    [
      "no environment",
      "postgresql://localhost/{environment}",
      undefined,
      undefined,
    ],
    [
      "an environment that names no database",
      "postgresql://localhost/{environment}",
      "..",
      undefined,
    ],
  ])("fills %s", (_, url, environment, expected) => {
    expect(environmentDatabase(url, environment)).toBe(expected);
  });
});
