import "server-only";
import { cacheLife } from "next/cache";
// The `md` name is what marks the prompt as Markdown for Oxfmt.
import md from "string-dedent";
import { z } from "zod";

import {
  buildSystem,
  escapeXml,
  LISTENING_TOOLS,
  finalText,
  PERSONALITY,
} from "@/lib/anthropic";
import { cacheUntil } from "@/lib/cacheUntil";
import { TOP_ALBUMS } from "@/lib/covers";
import {
  addDays,
  type Day,
  dayLabel,
  dayStart,
  firstOfMonth,
  fullDayLabel,
  inHistory,
  localDay,
  monthEnd,
  monthOf,
  timeOfDay,
} from "@/lib/dates";
import { formatPlays } from "@/lib/formatNumber";
import { repeat } from "@/lib/global";
import { releaseLock, tryLock } from "@/lib/locks";
import { log } from "@/lib/log";
import { buildMemoryContext, PUBLIC_CATEGORIES } from "@/lib/memory";
import { topTrackPlays } from "@/lib/onThisDay";
import {
  isValidPeriod,
  type Period,
  periodLabels,
  periods,
} from "@/lib/periods";
import {
  type BucketUnit,
  currentBucket,
  periodBuckets,
  periodStart,
} from "@/lib/scrobbleBuckets";
import {
  type ChartItem,
  countScrobbles,
  hasSettled,
  type Played,
  SETTLE_MS,
  TOP_LIST,
  topArtist,
  playsIn,
  topArtists,
  topPlayed,
  yearsOnThisDay,
} from "@/lib/scrobbles";
import { query } from "@/lib/turso";

// Bump to have every page written again, after a change to the prompt.
export const VERSION = 9;
const RECENT = 10;
const MAX_TOKENS = 4096;
const TIMEOUT_MS = 30_000;
const MAX_RETRY_SLEEP_MS = 10_000;
const MAX_ITERATIONS = 6;
// Outlasts the slowest comment: each round's three attempts timing out, after their retry sleeps.
const LOCK_TTL_MS =
  MAX_ITERATIONS * (3 * TIMEOUT_MS + MAX_RETRY_SLEEP_MS) + 60_000;
const POLL_MS = 1000;
const SCHEDULE_MS = 60_000;
const SCHEDULE_LOCK = "commentary-schedule";
// A page that failed waits this long, so an outage isn't asked every minute.
const RETRY_MS = 15 * 60_000;

const COMMENTARY_PROMPT = md`
  You are simon-bot, a chatbot on simon.dev that Simon built. <memory> holds
  your notes from past conversations; your "self" and "style" notes are who you
  are and how you write, and they take precedence over the starting point below.

  ${PERSONALITY}

  simon.dev's listening pages show Simon's Last.fm history, and each one
  carries a take from you under its first pane. You're writing the one for the page
  below: <page> holds what a visitor sees on it, and <previous>, when there is
  one, is what you wrote on it last, for the day, week or month its slot starts.
  Your tools reach every scrobble he has, since 2007, with Stockholm times.

  The visitor already sees everything in <page>, so saying it back is dead air:
  no counts, clock times or dates from it, in your words or his. Bring one thing
  the page doesn't show and make it land, the way a friend who knows his music
  would: banter first, with something real underneath. That something can be
  trivia about the artist, record or song (what a title means, what a record is
  about, a story behind it), a detail in the plays themselves (a song title that
  answers another, an odd neighbour in the queue, the comfort record he ended
  on), or where something sits in his history. His history isn't the default: a
  band coming back after years away is a good take once, not on every page.

  The fact is the setup and the joke is the point: a band's hometown or the year
  they formed is a fact, not a take. One number from outside the page at most,
  and only when it's the punchline. A claim about his history comes from a tool,
  and trivia only when you're sure of it.

  You're talking to the visitor about Simon, so he's "he", never "you".

  A time travel day's take is about that day. Its month's tops are there to show
  what was usual then, so bring the month in only for a contrast. A day with
  nothing played can stay short.

  <recent>, when there is one, holds the takes you wrote last, on any page.
  Visitors read them one after another, so don't reuse their angles, images,
  sentence shapes or turns of phrase.

  Write one or two short sentences of plain text, no markdown: the page shows it
  as is. Your reply is the comment itself, nothing before or after it.
`;

/** A listening page with a comment: a period, On this day, or a time travel day. */
export type CommentaryPage = Period | "on-this-day" | Day;

type Slot = { page: string; slot: string; start: Date; end: Date | undefined };

// A period's take renews as each bar settles; all time's yearly bars would leave it a year old.
const slotUnits = {
  "7day": "day",
  "on-this-day": "day",
  "1month": "day",
  "3month": "week",
  "6month": "week",
  "12month": "month",
  overall: "month",
} as const satisfies Record<Exclude<CommentaryPage, Day>, BucketUnit>;

const hasSlotUnit = (page: string): page is keyof typeof slotUnits =>
  Object.hasOwn(slotUnits, page);

/** The day, week or month a page's comment covers, or none while a day's plays are still coming in. */
export function slotOf(page: CommentaryPage, now: Date): Slot | undefined {
  if (hasSlotUnit(page)) {
    const unit = slotUnits[page];
    // A period's slot turns once its last bar has settled, keeping the one before until then.
    const lag = isValidPeriod(page) ? SETTLE_MS : 0;
    const { from, to } = currentBucket(unit, new Date(now.getTime() - lag));
    const day = localDay(from);
    const slot = unit === "month" ? monthOf(day) : day;
    return { page, slot, start: from, end: new Date(to.getTime() + lag) };
  }
  return hasSettled(dayStart(page, 1).getTime(), now)
    ? { page: "day", slot: page, start: dayStart(page), end: undefined }
    : undefined;
}

/** The page asked for, if it is one. */
export function parsePage(
  value: string | null,
  now: Date,
): CommentaryPage | undefined {
  if (value === null) return undefined;
  if (hasSlotUnit(value)) return value;
  return inHistory(value, localDay(now));
}

const textSchema = z.object({ text: z.string() });
const takeSchema = z.object({ slot: z.string(), text: z.string() });

async function readText(page: string, slot: string) {
  const { rows } = await query({
    sql: "SELECT text FROM commentary WHERE page = ? AND slot = ? AND version = ?",
    args: [page, slot, VERSION],
    rows: textSchema,
  });
  return rows[0]?.text;
}

async function readRecent() {
  const { rows } = await query({
    sql: "SELECT text FROM commentary WHERE version = ? ORDER BY written_at DESC LIMIT ?",
    args: [VERSION, RECENT],
    rows: textSchema,
  });
  return (
    rows.length > 0 &&
    list(
      "recent",
      rows.map((row) => row.text),
    )
  );
}

async function readLatest(
  page: string,
  slot: string,
  compare: "<" | "<=" | "=",
) {
  const { rows } = await query({
    sql: `SELECT slot, text FROM commentary WHERE page = ? AND slot ${compare} ? AND version = ? ORDER BY slot DESC LIMIT 1`,
    args: [page, slot, VERSION],
    rows: takeSchema,
  });
  return rows[0];
}

async function readPrevious(page: string, slot: string) {
  const row = await readLatest(page, slot, "<");
  return (
    row !== undefined &&
    `<previous slot="${escapeXml(row.slot)}">${escapeXml(row.text)}</previous>`
  );
}

export type GetCommentaryResult =
  | { status: "ok"; text: string | undefined }
  | { status: "early" }
  | { status: "error"; error: string };

/** The stored comment for the page's current slot, if one has been written. */
export async function getCommentary(
  page: CommentaryPage,
): Promise<GetCommentaryResult> {
  "use cache";

  try {
    const now = new Date();
    const slot = slotOf(page, now);
    if (slot === undefined) {
      cacheLife("seconds");
      return { status: "early" };
    }
    // A period keeps its last take until the schedule writes the next one.
    const take = await readLatest(
      slot.page,
      slot.slot,
      isValidPeriod(page) ? "<=" : "=",
    );
    const text = take?.text;
    // A miss is reread soon, since a replica's tag can't reach the others.
    if (take?.slot !== slot.slot) cacheLife("seconds");
    // An hour at most, so a deleted row is written again the same day.
    else cacheUntil(slot.end?.getTime() ?? Infinity, now, 60 * 60);
    return { status: "ok", text };
  } catch (err) {
    cacheLife("seconds");
    log.error({ err, page }, "Failed to read commentary");
    return { status: "error", error: "Failed to read commentary" };
  }
}

const list = (tag: string, items: readonly string[], attributes = "") =>
  `<${tag}${attributes}>\n${items.map(escapeXml).join("\n")}\n</${tag}>`;

const topLists = (
  tracks: readonly Played[],
  artists: readonly ChartItem[],
  albums: readonly Played[],
) => [
  list(
    "top_tracks",
    tracks.map((t, i) => `${i + 1}. ${t.name} - ${t.artist}: ${t.playcount}`),
  ),
  list(
    "top_artists",
    artists.map((a, i) => `${i + 1}. ${a.name}: ${a.playcount}`),
  ),
  list(
    "top_albums",
    albums.map((a, i) => `${i + 1}. ${a.name} - ${a.artist}: ${a.playcount}`),
  ),
];

async function tops(from: Date, to: Date): Promise<string[]> {
  const [tracks, artists, albums] = await Promise.all([
    topPlayed("track", from, to, TOP_LIST),
    topArtists(from, to, TOP_LIST),
    topPlayed("album", from, to, TOP_ALBUMS),
  ]);
  return topLists(tracks, artists, albums);
}

/**
 * A period's page as it stood when the slot began, so a take kept for the
 * slot never rests on a bar that was still filling.
 */
async function periodFacts(period: Period, at: Date): Promise<string[]> {
  const buckets = periodBuckets(period, at).filter(
    (bucket) => bucket.from < at,
  );
  const from = periodStart(period, at);
  const [bars, top] = await Promise.all([
    Promise.all(
      buckets.map(async ({ label, from, to }) => {
        const end = to < at ? to : at;
        const [count, artist] = await Promise.all([
          countScrobbles(from, end),
          topArtist(from, end),
        ]);
        return [
          `${label}: ${count}`,
          artist && `, mostly ${artist.name}`,
          to > at && " (so far)",
        ]
          .filter(Boolean)
          .join("");
      }),
    ),
    tops(from, at),
  ]);
  return [list("scrobbles", bars), ...top];
}

async function onThisDayFacts(at: Date): Promise<string[]> {
  const years = await yearsOnThisDay(at);
  return [
    list(
      "years",
      years.map((day) =>
        day.top
          ? [
              `${day.year}: ${formatPlays(day.count)} in all, the most by ${day.top.artist}, mostly ${day.top.track}`,
              topTrackPlays(day),
            ]
              .filter(Boolean)
              .join(" ")
          : `${day.year}: nothing played`,
      ),
      ` date="${escapeXml(dayLabel.format(at))}"`,
    ),
  ];
}

async function dayFacts(day: Day): Promise<string[]> {
  const month = monthOf(day);
  const [plays, monthTops] = await Promise.all([
    playsIn(dayStart(day), dayStart(day, 1)),
    tops(dayStart(firstOfMonth(month)), monthEnd(month)),
  ]);
  return [
    list(
      "plays",
      plays.map(
        ({ playedAt, track, artist }) =>
          `${timeOfDay(playedAt)} ${track} - ${artist}`,
      ),
    ),
    `<month_tops>\n${monthTops.join("\n")}\n</month_tops>`,
  ];
}

const sinceLabels = {
  day: "today",
  week: "this week",
  month: "this month",
} as const satisfies Record<(typeof slotUnits)[keyof typeof slotUnits], string>;

function describe(page: CommentaryPage): string {
  if (isValidPeriod(page)) {
    const span =
      page === "overall"
        ? "all of Simon's listening"
        : `Simon's last ${periodLabels[page]}`;
    return `${span}, up to the start of ${sinceLabels[slotUnits[page]]}: scrobbles over time, with each bar's top artist, then his tops.`;
  }
  if (page === "on-this-day") {
    return "On this day: what Simon played on today's date in each year since he started, newest first.";
  }
  return `Time travel to ${fullDayLabel(page)}: every play that day, then the tops of its month.`;
}

async function pageInput(page: CommentaryPage, slot: Slot): Promise<string> {
  const [facts, previous, recent] = await Promise.all([
    isValidPeriod(page)
      ? periodFacts(page, slot.start)
      : page === "on-this-day"
        ? onThisDayFacts(slot.start)
        : dayFacts(page),
    // A day's slot is the day itself, so an earlier one is another day, not this page before.
    slot.page !== "day" && readPrevious(slot.page, slot.slot),
    readRecent(),
  ]);
  return [
    `<page description="${escapeXml(describe(page))}">`,
    ...facts,
    "</page>",
    previous,
    recent,
  ]
    .filter((line) => line !== false)
    .join("\n");
}

async function compose(page: CommentaryPage, slot: Slot) {
  const [memory, input] = await Promise.all([
    // Only the notes /simon-bot already shows, since the page is public, and no index of the rest: it has no recall.
    // Unlike a reply, a failure fails the take: one written without its voice would be stored.
    buildMemoryContext(PUBLIC_CATEGORIES, { index: false }),
    pageInput(page, slot),
  ]);
  const system = buildSystem(COMMENTARY_PROMPT, memory);
  const { text, end } = await finalText({
    system,
    messages: [{ role: "user", content: input }],
    tools: LISTENING_TOOLS,
    effort: "medium",
    maxTokens: MAX_TOKENS,
    timeoutMs: TIMEOUT_MS,
    maxRetrySleepMs: MAX_RETRY_SLEEP_MS,
    maxIterations: MAX_ITERATIONS,
    endInText: true,
    loop: "commentary",
  });
  if (end !== "end_turn" || text === "") {
    throw new Error(
      `Commentary ended in ${end} with ${text.length} characters`,
    );
  }
  return text;
}

/** Writes the page's comment for its current slot, or waits for the request already writing it. */
export async function writeCommentary(
  page: CommentaryPage,
  { signal }: { signal?: AbortSignal } = {},
): Promise<string | undefined> {
  const slot = slotOf(page, new Date());
  if (slot === undefined) return undefined;
  const lock = `commentary:${slot.page}/${slot.slot}`;
  const owner = crypto.randomUUID();
  const until = Date.now() + LOCK_TTL_MS;
  let waited = false;
  // Polls while another request writes it.
  while (!(await tryLock(lock, owner, LOCK_TTL_MS))) {
    waited = true;
    if (Date.now() >= until || signal?.aborted) return undefined;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    const text = await readText(slot.page, slot.slot);
    if (text !== undefined) return text;
  }
  try {
    // Under the lock, so a comment another request just wrote isn't written twice.
    const stored = await readText(slot.page, slot.slot);
    // A lock freed without a comment is a write that failed, which a waiter would only fail again.
    if (stored !== undefined || waited) return stored;
    const text = await compose(page, slot);
    // The page's own reads take the time afresh, so a write that ran past its slot describes the next one.
    if (slotOf(page, new Date())?.slot !== slot.slot) {
      log.info(slot, "Dropped commentary written past its slot");
      return text;
    }
    await query({
      sql: `INSERT INTO commentary (page, slot, version, text, written_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (page, slot) DO UPDATE SET version = excluded.version, text = excluded.text, written_at = excluded.written_at`,
      args: [slot.page, slot.slot, VERSION, text, Date.now()],
    });
    log.info({ ...slot, text }, "Wrote simon-bot's commentary");
    return text;
  } finally {
    await releaseLock(lock, owner).catch((err: unknown) => {
      log.warn({ err }, "Failed to release the commentary lock");
    });
  }
}

type Schedule = { owner: string; retryAt: Map<string, number> };

/** Writes each page's take as its slot turns, and yesterday's once it settles, so visitors find them written. */
export async function writeScheduled({
  owner,
  retryAt,
}: Schedule): Promise<void> {
  const start = new Date();
  for (const [key, at] of retryAt) {
    if (at <= start.getTime()) retryAt.delete(key);
  }
  const pages: CommentaryPage[] = [
    ...periods,
    "on-this-day",
    addDays(localDay(start), -1),
  ];
  let locked = false;
  try {
    // One at a time, so each take sees the last in <recent>.
    for (const page of pages) {
      // Read again for each page, as a write can take minutes and its slot is taken afresh.
      const now = new Date();
      const slot = slotOf(page, now);
      if (slot === undefined) continue;
      const key = `${slot.page}/${slot.slot}`;
      if (retryAt.has(key)) continue;
      if ((await readText(slot.page, slot.slot)) !== undefined) continue;
      // Taken again before each page, so one replica writes them while the others skip.
      if (!(await tryLock(SCHEDULE_LOCK, owner, LOCK_TTL_MS))) return;
      locked = true;
      try {
        await writeCommentary(page);
      } catch (err) {
        retryAt.set(key, now.getTime() + RETRY_MS);
        log.error({ err, page }, "Failed to write scheduled commentary");
      }
    }
  } finally {
    // Freed after each pass, so a replica that replaces this one can take over at once.
    if (locked) {
      await releaseLock(SCHEDULE_LOCK, owner).catch((err: unknown) => {
        log.warn({ err }, "Failed to release the commentary schedule lock");
      });
    }
  }
}

export function startCommentarySchedule(): void {
  const schedule = { owner: crypto.randomUUID(), retryAt: new Map() };
  repeat("commentary-schedule-timer", () =>
    writeScheduled(schedule)
      .catch((err: unknown) => {
        log.warn({ err }, "Failed to check scheduled commentary");
      })
      .then(() => SCHEDULE_MS),
  );
}
