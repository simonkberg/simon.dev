import { cacheLife } from "next/cache";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  getDayPlays,
  getOnThisDay,
  getTopArtists,
  getTopTracks,
} from "@/actions/listening";
import { finalText, LISTENING_TOOLS, type LoopEnd } from "@/lib/anthropic";
import { releaseLock, tryLock } from "@/lib/locks";
import { log } from "@/lib/log";
import { buildMemoryContext, PUBLIC_CATEGORIES } from "@/lib/memory";
import { BOOTSTRAP, MIGRATIONS } from "@/lib/migrations";
import { periods } from "@/lib/periods";
import { query } from "@/lib/turso";
import { topAlbum } from "@/mocks/listening";
import { sqliteBeforeEach, selectRows } from "@/mocks/sqlite";

import {
  getCommentary,
  parsePage,
  slotOf,
  writeCommentary,
  writeScheduled,
  VERSION,
} from "./commentary";

vi.mock(import("@/lib/turso"), async () =>
  (await import("@/mocks/sqlite")).mockTurso(),
);

vi.mock(import("next/cache"), () => ({ cacheLife: vi.fn() }));

vi.mock(import("@/lib/anthropic"), async (importOriginal) => ({
  ...(await importOriginal()),
  finalText: vi.fn(),
}));

vi.mock(import("@/lib/locks"), async (importOriginal) => ({
  ...(await importOriginal()),
  tryLock: vi.fn(async () => true),
  releaseLock: vi.fn(async () => {}),
}));

vi.mock(import("@/actions/listening"), () => ({
  getTopTracks: vi.fn(async () => ({
    status: "ok" as const,
    tracks: [{ rank: 1, name: "Bones", artist: "Frog", playcount: 8 }],
  })),
  getTopArtists: vi.fn(async () => ({
    status: "ok" as const,
    artists: [{ rank: 1, name: "Frog & Toad", playcount: 76 }],
  })),
  getTopAlbums: vi.fn(async () => ({
    status: "ok" as const,
    albums: [topAlbum("Grimm Tales", "Frog", 1)],
  })),
  getOnThisDay: vi.fn(async () => ({
    status: "ok" as const,
    days: {
      date: "Oct 31",
      years: [
        {
          year: "2025",
          day: "2025-10-31" as const,
          count: 35,
          top: {
            artist: "Black Country, New Road",
            track: "Snow Globes",
            plays: 4,
          },
        },
        { year: "2024", day: "2024-10-31" as const, count: 0 },
      ],
    },
  })),
  getDayPlays: vi.fn(async () => ({
    status: "ok" as const,
    plays: [
      { time: "00:05", name: "I'm Jim Morrison, I'm Dead", artist: "Mogwai" },
    ],
  })),
}));

sqliteBeforeEach(query, [...BOOTSTRAP, ...MIGRATIONS]);

// Noon on Saturday, October 31st, in Stockholm.
const NOW = new Date("2026-10-31T11:00:00Z");

function reply(text: string, end: LoopEnd = "end_turn") {
  vi.mocked(finalText).mockResolvedValue({ text, end });
}

const play = (at: string, artist: string, track: string, album: string) =>
  query({
    sql: "INSERT INTO scrobbles VALUES (?, ?, ?, ?)",
    args: [new Date(at).getTime(), artist, track, album],
  });

const store = (
  page: string,
  slot: string,
  text: string,
  { version = VERSION, writtenAt = 0 } = {},
) =>
  query({
    sql: "INSERT INTO commentary VALUES (?, ?, ?, ?, ?)",
    args: [page, slot, version, text, writtenAt],
  });

const stored = async () =>
  await selectRows(
    query,
    "SELECT page, slot, text FROM commentary ORDER BY slot",
  );

function input(): string {
  const content = vi.mocked(finalText).mock.calls[0]?.[0].messages[0]?.content;
  return typeof content === "string" ? content : "";
}

describe("parsePage", () => {
  it.each([
    ["7day", "7day"],
    ["on-this-day", "on-this-day"],
    ["2019-03-04", "2019-03-04"],
    ["yesterday", undefined],
    [null, undefined],
  ])("should read %s as %s", (value, page) => {
    expect(parsePage(value, NOW)).toBe(page);
  });
});

describe("slotOf", () => {
  it.each([
    [
      "7day",
      "7day",
      "2026-10-31",
      "2026-10-30T23:00:00Z",
      "2026-11-01T00:00:00Z",
    ],
    [
      "on-this-day",
      "on-this-day",
      "2026-10-31",
      "2026-10-30T23:00:00Z",
      "2026-10-31T23:00:00Z",
    ],
    // The week starts on Monday, and ends after summer time does.
    [
      "3month",
      "3month",
      "2026-10-26",
      "2026-10-25T23:00:00Z",
      "2026-11-02T00:00:00Z",
    ],
    [
      "12month",
      "12month",
      "2026-10",
      "2026-09-30T22:00:00Z",
      "2026-11-01T00:00:00Z",
    ],
    ["2019-03-04", "day", "2019-03-04", "2019-03-03T23:00:00Z", undefined],
  ] as const)("should give %s its slot", (page, key, slot, start, end) => {
    expect(slotOf(page, NOW)).toEqual({
      page: key,
      slot,
      start: new Date(start),
      end: end === undefined ? undefined : new Date(end),
    });
  });

  it("should keep a period on its last slot while the bar that ended settles", () => {
    // 00:30 on November 1st.
    expect(slotOf("7day", new Date("2026-10-31T23:30:00Z"))?.slot).toBe(
      "2026-10-31",
    );
  });

  it("should leave a day without a slot while its plays come in", () => {
    // 00:30 on November 1st: the 31st ended half an hour ago.
    expect(
      slotOf("2026-10-31", new Date("2026-10-31T23:30:00Z")),
    ).toBeUndefined();
  });
});

describe("getCommentary", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  });

  it("should keep the slot's comment an hour at most", async () => {
    await store("7day", "2026-10-30", "yesterday's");
    await store("7day", "2026-10-31", "today's");

    await expect(getCommentary("7day")).resolves.toEqual({
      status: "ok",
      text: "today's",
    });
    expect(cacheLife).toHaveBeenCalledWith(
      expect.objectContaining({ revalidate: 60 * 60 }),
    );
  });

  it("should keep a day's comment past any end", async () => {
    await store("day", "2019-03-04", "mogwai monday");

    await expect(getCommentary("2019-03-04")).resolves.toEqual({
      status: "ok",
      text: "mogwai monday",
    });
    expect(cacheLife).toHaveBeenCalledWith(
      expect.objectContaining({ revalidate: 60 * 60 }),
    );
  });

  it("should keep a period's last take, rereading soon, until the next is written", async () => {
    await store("7day", "2026-10-30", "yesterday's");

    await expect(getCommentary("7day")).resolves.toEqual({
      status: "ok",
      text: "yesterday's",
    });
    expect(cacheLife).toHaveBeenCalledWith("seconds");
  });

  it("should leave On this day without yesterday's take", async () => {
    await store("on-this-day", "2026-10-30", "another date");

    await expect(getCommentary("on-this-day")).resolves.toEqual({
      status: "ok",
      text: undefined,
    });
  });

  it("should reread soon when none matches the prompt's version", async () => {
    await store("7day", "2026-10-31", "old prompt", { version: 0 });

    await expect(getCommentary("7day")).resolves.toEqual({
      status: "ok",
      text: undefined,
    });
    expect(cacheLife).toHaveBeenCalledWith("seconds");
  });

  it("should call a day still taking plays early", async () => {
    await expect(getCommentary("2026-10-31")).resolves.toEqual({
      status: "early",
    });
    expect(query).not.toHaveBeenCalled();
    expect(cacheLife).toHaveBeenCalledWith("seconds");
  });

  it("should return an error when the read fails", async () => {
    vi.mocked(query).mockRejectedValueOnce(new Error("down"));

    await expect(getCommentary("7day")).resolves.toEqual({
      status: "error",
      error: "Failed to read commentary",
    });
    expect(cacheLife).toHaveBeenCalledWith("seconds");
  });
});

describe("writeCommentary", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    reply("frog ate the week");
  });

  it("should write a period's comment from its page as the slot began, and the last one", async () => {
    await store("7day", "2026-10-30", "goats <again>");
    await play(
      "2026-10-25T10:00:00Z",
      "The Mountain Goats",
      "Up the Wolves",
      "The Sunset Tree",
    );
    await play(
      "2026-10-25T10:05:00Z",
      "The Mountain Goats",
      "Up the Wolves",
      "The Sunset Tree",
    );
    await play("2026-10-30T10:00:00Z", "Frog & Toad", "Bones", "Grimm Tales");
    // Today's, which the slot started before.
    await play("2026-10-31T10:00:00Z", "Smog", "Held", "Knock Knock");

    await expect(writeCommentary("7day")).resolves.toBe("frog ate the week");

    expect(vi.mocked(finalText).mock.calls[0]?.[0]).toMatchObject({
      system: [
        { text: expect.stringContaining("comment") },
        { text: await buildMemoryContext(PUBLIC_CATEGORIES, { index: false }) },
      ],
      tools: LISTENING_TOOLS,
      endInText: true,
      loop: "commentary",
    });
    expect(input()).toContain(
      `<page description="Simon's last 7 days, up to the start of today: scrobbles over time, with each bar's top artist, then his tops.">
<scrobbles>
Oct 25: 2, mostly The Mountain Goats
Oct 26: 0
Oct 27: 0
Oct 28: 0
Oct 29: 0
Oct 30: 1, mostly Frog &amp; Toad
</scrobbles>
<top_tracks>
1. Up the Wolves - The Mountain Goats: 2
2. Bones - Frog &amp; Toad: 1
</top_tracks>
<top_artists>
1. The Mountain Goats: 2
2. Frog &amp; Toad: 1
</top_artists>
<top_albums>
1. The Sunset Tree - The Mountain Goats: 2
2. Grimm Tales - Frog &amp; Toad: 1
</top_albums>
</page>
<previous slot="2026-10-30">goats &lt;again&gt;</previous>`,
    );
    expect(await stored()).toEqual([
      { page: "7day", slot: "2026-10-30", text: "goats <again>" },
      { page: "7day", slot: "2026-10-31", text: "frog ate the week" },
    ]);
    expect(releaseLock).toHaveBeenCalledWith(
      "commentary:7day/2026-10-31",
      vi.mocked(tryLock).mock.calls[0]?.[1],
    );
  });

  it("should describe all time, counting this year only up to the month", async () => {
    await play("2026-09-29T10:00:00Z", "Smog", "Held", "Knock Knock");
    // After the start of October, the month's slot.
    await play("2026-10-02T10:00:00Z", "Smog", "Held", "Knock Knock");

    await writeCommentary("overall");

    expect(input()).toContain(
      "<page description=\"all of Simon's listening, up to the start of this month: scrobbles",
    );
    expect(input()).toContain("2026: 1, mostly Smog (so far)\n</scrobbles>");
  });

  it("should write On this day from its years", async () => {
    await writeCommentary("on-this-day");

    expect(input()).toContain(`<years date="Oct 31">
2025: 35 plays in all, the most by Black Country, New Road, mostly Snow Globes (4 plays)
2024: nothing played
</years>`);
  });

  it("should write a day from its plays and month, without another day's comment", async () => {
    await store("day", "2019-03-03", "sunday");

    await writeCommentary("2019-03-04");

    expect(getDayPlays).toHaveBeenCalledWith("2019-03-04");
    expect(getTopTracks).toHaveBeenCalledWith("2019-03");
    expect(input()).toContain(`<plays>
00:05 I'm Jim Morrison, I'm Dead - Mogwai
</plays>
<month_tops>`);
    expect(input()).not.toContain("<previous");
  });

  it("should show the latest comments on any page, newest first", async () => {
    await store("day", "2019-03-03", "older", { writtenAt: 1 });
    await store("1month", "2026-10-26", "newer", { writtenAt: 2 });
    await store("day", "2019-03-02", "old prompt", {
      version: 0,
      writtenAt: 3,
    });

    await writeCommentary("2019-03-04");

    expect(input()).toContain(`<recent>
newer
older
</recent>`);
  });

  it("should replace a comment from an older prompt, without following one", async () => {
    await store("7day", "2026-10-30", "older prompt", { version: 0 });
    await store("7day", "2026-10-31", "old prompt", { version: 0 });

    await writeCommentary("7day");

    expect(input()).not.toContain("<previous");
    expect(await stored()).toEqual([
      { page: "7day", slot: "2026-10-30", text: "older prompt" },
      { page: "7day", slot: "2026-10-31", text: "frog ate the week" },
    ]);
  });

  it("should return the comment another request stored before the lock", async () => {
    await store("7day", "2026-10-31", "already here");

    await expect(writeCommentary("7day")).resolves.toBe("already here");
    expect(finalText).not.toHaveBeenCalled();
  });

  it("should wait for the request holding the lock", async () => {
    vi.useFakeTimers({ now: NOW });
    vi.mocked(tryLock).mockResolvedValue(false);

    const written = writeCommentary("7day");
    await vi.advanceTimersByTimeAsync(1000);
    await store("7day", "2026-10-31", "theirs");
    await vi.advanceTimersByTimeAsync(1000);

    await expect(written).resolves.toBe("theirs");
    expect(finalText).not.toHaveBeenCalled();
  });

  it("should give up when the request holding the lock failed", async () => {
    vi.useFakeTimers({ now: NOW });
    vi.mocked(tryLock).mockResolvedValueOnce(false);

    const written = writeCommentary("7day");
    await vi.advanceTimersByTimeAsync(1000);

    await expect(written).resolves.toBeUndefined();
    expect(finalText).not.toHaveBeenCalled();
    expect(releaseLock).toHaveBeenCalled();
  });

  it("should stop waiting once the request is gone", async () => {
    vi.useFakeTimers({ now: NOW });
    vi.mocked(tryLock).mockResolvedValue(false);
    const controller = new AbortController();

    const written = writeCommentary("7day", { signal: controller.signal });
    await vi.advanceTimersByTimeAsync(1000);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1000);

    await expect(written).resolves.toBeUndefined();
  });

  it("should not store a comment that ran past its slot", async () => {
    vi.mocked(finalText).mockImplementation(async () => {
      // The day's bar settles while it writes.
      vi.setSystemTime(new Date("2026-11-01T00:00:00Z"));
      return { text: "frog ate the week", end: "end_turn" };
    });

    await expect(writeCommentary("7day")).resolves.toBe("frog ate the week");
    expect(await stored()).toEqual([]);
    expect(log.info).toHaveBeenCalledWith(
      {
        page: "7day",
        slot: "2026-10-31",
        start: expect.any(Date),
        end: expect.any(Date),
      },
      "Dropped commentary written past its slot",
    );
  });

  it("should write nothing for a day whose plays are still coming in", async () => {
    await expect(writeCommentary("2026-10-31")).resolves.toBeUndefined();
    expect(tryLock).not.toHaveBeenCalled();
  });

  it("should fail and release the lock when the bot is cut off", async () => {
    reply("frog ate", "max_tokens");

    await expect(writeCommentary("7day")).rejects.toThrow(
      "Commentary ended in max_tokens with 8 characters",
    );
    expect(releaseLock).toHaveBeenCalled();
    expect(await stored()).toEqual([]);
  });

  it("should keep the comment when the lock fails to release", async () => {
    const err = new Error("down");
    vi.mocked(releaseLock).mockRejectedValueOnce(err);

    await expect(writeCommentary("7day")).resolves.toBe("frog ate the week");
    expect(log.warn).toHaveBeenCalledWith(
      { err },
      "Failed to release the commentary lock",
    );
  });
});

describe("writeScheduled", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    reply("frog ate the week");
  });

  it("should write each period whose slot has no take yet", async () => {
    await store("7day", "2026-10-31", "already here");

    await writeScheduled("replica");

    expect(finalText).toHaveBeenCalledTimes(periods.length - 1);
    expect(await stored()).toHaveLength(periods.length);
    expect(tryLock).toHaveBeenCalledWith(
      "commentary-schedule",
      "replica",
      expect.any(Number),
    );
  });

  it("should leave them to the replica holding the schedule", async () => {
    vi.mocked(tryLock).mockImplementation(
      async (name) => name !== "commentary-schedule",
    );

    await writeScheduled("replica");

    expect(finalText).not.toHaveBeenCalled();
  });

  it("should go on past a period that fails", async () => {
    vi.mocked(finalText).mockRejectedValueOnce(new Error("overloaded"));

    await writeScheduled("replica");

    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ page: periods[0] }),
      "Failed to write scheduled commentary",
    );
    expect(await stored()).toHaveLength(periods.length - 1);
  });
});

describe("page facts", () => {
  const down = { status: "error" as const, error: "down" };

  it.each([
    [
      "On this day's years",
      "on-this-day",
      () => vi.mocked(getOnThisDay).mockResolvedValueOnce(down),
    ],
    [
      "a day's plays",
      "2019-03-04",
      () => vi.mocked(getDayPlays).mockResolvedValueOnce(down),
    ],
    [
      "a day's month",
      "2019-03-04",
      () => vi.mocked(getTopArtists).mockResolvedValueOnce(down),
    ],
  ] as const)("should write nothing without %s", async (_, page, fail) => {
    fail();

    await expect(writeCommentary(page)).rejects.toThrow(
      "Commentary is missing part of the page",
    );
    expect(finalText).not.toHaveBeenCalled();
    expect(await stored()).toEqual([]);
  });

  it("should write nothing when a period's plays fail to read", async () => {
    const read = vi.mocked(query).getMockImplementation();
    vi.mocked(query).mockImplementation(async (statement) => {
      if (statement.sql.includes("FROM scrobbles")) throw new Error("down");
      return read!(statement);
    });

    await expect(writeCommentary("7day")).rejects.toThrow("down");
    expect(finalText).not.toHaveBeenCalled();
    expect(await stored()).toEqual([]);
  });
});
