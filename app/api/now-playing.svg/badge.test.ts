// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { MIGRATIONS } from "@/lib/migrations";
import { panesHex } from "@/mocks/panes";
import { createSqliteQuery, selectRows } from "@/mocks/sqlite";

// The Go handler can't import the site's palette or schema, so these read its source.
const source = (file: string) =>
  readFileSync(join(import.meta.dirname, file), "utf8");

describe("the badge's palette", () => {
  const svg = source("svg.go");
  const [light, dark] = [...svg.matchAll(/:root \{([^}]*)\}/g)].map(
    (match) => match[1] ?? "",
  );

  it.each(["--ground", "--rule", "--ink", "--muted", "--accent"])(
    "matches panes' %s",
    (property) => {
      const hex = (block = "") =>
        new RegExp(`${property}: (#[0-9a-f]{6});`).exec(block)?.[1];
      expect(hex(light)).toBe(panesHex(property, "light"));
      expect(hex(dark)).toBe(panesHex(property, "dark"));
    },
  );
});

describe("the badge's query", () => {
  const sql = /const latestSQL = `([^`]*)`/.exec(source("turso.go"))?.[1] ?? "";

  it("reads what plays over the latest scrobble, then the latest scrobble", async () => {
    const query = createSqliteQuery(MIGRATIONS);
    await query({
      sql: `INSERT INTO scrobbles (played_at, artist, track, album)
       VALUES (1000, 'Burial', 'Archangel', 'Untrue'), (2000, 'Burial', 'Etched Headplate', 'Untrue')`,
    });
    await query({
      sql: `INSERT INTO now_playing (id, artist, track, album, until)
       VALUES (1, 'Boards of Canada', 'Roygbiv', 'Music Has the Right to Children', 5000)`,
    });

    expect(await selectRows(query, sql, [4000])).toEqual([
      expect.objectContaining({ played_at: null, track: "Roygbiv" }),
    ]);
    expect(await selectRows(query, sql, [6000])).toEqual([
      expect.objectContaining({ played_at: 2000, track: "Etched Headplate" }),
    ]);
  });
});
