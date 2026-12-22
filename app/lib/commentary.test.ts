import { beforeEach, describe, expect, it, vi } from "bun:test";

import { cacheLife } from "next/cache";

import { finalText, LISTENING_TOOLS, type LoopEnd } from "@/lib/anthropic";
import { query } from "@/lib/database";
import { releaseLock, tryLock } from "@/lib/locks";
import { log } from "@/lib/log";
import { buildMemoryContext, PUBLIC_CATEGORIES } from "@/lib/memory";
import { BOOTSTRAP, MIGRATIONS } from "@/lib/migrations";
import { periods } from "@/lib/periods";
import { postgresBeforeEach, selectRows } from "@/mocks/postgres";

import {
  getCommentary,
  parsePage,
  slotOf,
  startCommentarySchedule,
  VERSION,
  writeCommentary,
  writeScheduled,
} from "./commentary";

vi.mock(import("@/lib/database"), async () =>
  (await import("@/mocks/postgres")).mockDatabase(),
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

postgresBeforeEach(query, [...BOOTSTRAP, ...MIGRATIONS]);

// Noon on Saturday, October 31st, in Stockholm.
const NOW = new Date("2026-10-31T11:00:00Z");

function reply(text: string, end: LoopEnd = "end_turn") {
  vi.mocked(finalText).mockResolvedValue({ text, end });
}

const play = (at: string, artist: string, track: string, album: string) =>
  query({
    sql: "INSERT INTO scrobbles VALUES ($1, $2, $3, $4)",
    args: [new Date(at).getTime(), artist, track, album],
  });

const store = (
  page: string,
  slot: string,
  text: string,
  { version = VERSION, writtenAt = 0 } = {},
) =>
  query({
    sql: "INSERT INTO commentary VALUES ($1, $2, $3, $4, $5)",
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
    expect(parsePage(value, NOW)).toBe<unknown>(page);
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
    await play(
      "2025-10-31T09:00:00Z",
      "Black Country, New Road",
      "Snow Globes",
      "Ants From Up There",
    );
    await play(
      "2025-10-31T09:10:00Z",
      "Black Country, New Road",
      "Snow Globes",
      "Ants From Up There",
    );
    await play("2025-10-31T09:20:00Z", "Smog", "Held", "Knock Knock");

    await writeCommentary("on-this-day");

    expect(input()).toContain(`<years date="Oct 31">
2025: 3 plays in all, the most by Black Country, New Road, mostly Snow Globes (2 plays)
2024: nothing played
`);
  });

  it("should write a day from its plays and month, without another day's comment", async () => {
    await store("day", "2019-03-03", "sunday");
    await play(
      "2019-03-03T23:05:00Z",
      "Mogwai",
      "I'm Jim Morrison, I'm Dead",
      "Mr Beast",
    );
    // Later that month, so only in its tops.
    await play(
      "2019-03-20T12:00:00Z",
      "Mogwai",
      "Friend of the Night",
      "Mr Beast",
    );

    await writeCommentary("2019-03-04");

    expect(input()).toContain(`<plays>
00:05 I'm Jim Morrison, I'm Dead - Mogwai
</plays>
<month_tops>
<top_tracks>
1. Friend of the Night - Mogwai: 1
2. I'm Jim Morrison, I'm Dead - Mogwai: 1
</top_tracks>`);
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
  const schedule = () => ({ owner: "replica", retryAt: new Map() });

  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
    reply("frog ate the week");
  });

  it("should write each page whose slot has no take yet, and yesterday", async () => {
    await store("7day", "2026-10-31", "already here");

    await writeScheduled(schedule());

    expect(await stored()).toEqual(
      expect.arrayContaining([
        { page: "on-this-day", slot: "2026-10-31", text: "frog ate the week" },
        { page: "day", slot: "2026-10-30", text: "frog ate the week" },
        { page: "7day", slot: "2026-10-31", text: "already here" },
      ]),
    );
    expect(finalText).toHaveBeenCalledTimes(periods.length + 1);
    expect(tryLock).toHaveBeenCalledWith(
      "commentary-schedule",
      "replica",
      expect.any(Number),
    );
    expect(releaseLock).toHaveBeenCalledWith("commentary-schedule", "replica");
  });

  it("should leave yesterday until it settles", async () => {
    // Half past midnight in Stockholm.
    vi.setSystemTime(new Date("2026-10-30T23:30:00Z"));

    await writeScheduled(schedule());

    expect(await stored()).not.toContainEqual(
      expect.objectContaining({ page: "day" }),
    );
  });

  it("should leave them to the replica holding the schedule", async () => {
    vi.mocked(tryLock).mockImplementation(
      async (name) => name !== "commentary-schedule",
    );

    await writeScheduled(schedule());

    expect(finalText).not.toHaveBeenCalled();
  });

  it("should go on past a page that fails", async () => {
    vi.mocked(finalText).mockRejectedValueOnce(new Error("overloaded"));

    await writeScheduled(schedule());

    expect(log.error).toHaveBeenCalledWith(
      expect.objectContaining({ page: periods[0] }),
      "Failed to write scheduled commentary",
    );
    expect(await stored()).toHaveLength(periods.length + 1);
  });

  it("should keep going when the schedule lock fails to release", async () => {
    vi.mocked(releaseLock).mockRejectedValue(new Error("down"));

    await writeScheduled(schedule());

    expect(log.warn).toHaveBeenCalledWith(
      { err: new Error("down") },
      "Failed to release the commentary schedule lock",
    );
  });

  it("should try a failed page again only after a while", async () => {
    const state = schedule();
    vi.mocked(finalText).mockRejectedValueOnce(new Error("overloaded"));
    await writeScheduled(state);
    vi.mocked(finalText).mockClear();

    await writeScheduled(state);
    expect(finalText).not.toHaveBeenCalled();

    vi.setSystemTime(NOW.getTime() + 15 * 60_000);
    await writeScheduled(state);
    expect(finalText).toHaveBeenCalledOnce();
  });
});

describe("startCommentarySchedule", () => {
  it("should log a failed check and check again a minute later", async () => {
    vi.useFakeTimers({ now: NOW });
    reply("frog ate the week");
    vi.mocked(query).mockRejectedValueOnce(new Error("down"));

    startCommentarySchedule();
    await vi.waitFor(() =>
      expect(log.warn).toHaveBeenCalledWith(
        { err: new Error("down") },
        "Failed to check scheduled commentary",
      ),
    );
    expect(finalText).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(finalText).toHaveBeenCalled();
  });
});

describe("page facts", () => {
  it.each(["7day", "on-this-day", "2019-03-04"] as const)(
    "should write nothing for %s when its plays fail to read",
    async (page) => {
      const read = vi.mocked(query).getMockImplementation();
      vi.mocked(query).mockImplementation(async (statement) => {
        if (statement.sql.includes("FROM scrobbles")) throw new Error("down");
        return read!(statement);
      });

      await expect(writeCommentary(page)).rejects.toThrow("down");
      expect(finalText).not.toHaveBeenCalled();
      expect(await stored()).toEqual([]);
    },
  );
});
