"use server";

import { cacheLife, refresh } from "next/cache";

import { cacheUntil } from "@/lib/cacheUntil";
import {
  type Day,
  type Month,
  dayLabel,
  dayStart,
  firstOfMonth,
  inHistory,
  localDay,
  monthRange,
  nextMidnight,
  timeOfDay,
} from "@/lib/dates";
import { albumGetInfo, type AlbumInfo, albumUrl, bulk } from "@/lib/lastfm";
import { log } from "@/lib/log";
import { isValidPeriod, type Period, TOP_ALBUMS } from "@/lib/periods";
import {
  type ScrobbleBucket,
  monthBuckets,
  monthDayBuckets,
  periodBuckets,
  periodStart,
} from "@/lib/scrobbleBuckets";
import {
  type ChartItem,
  type DayInYear,
  countScrobbles,
  hasSettled,
  LATE_MS,
  type Played,
  playsIn,
  recentPlays,
  type RecentTrack,
  SETTLE_MS,
  topArtist,
  topArtists,
  TOP_LIST,
  topPlayed,
  yearsOnThisDay,
} from "@/lib/scrobbles";
import { inCacheFill } from "@/lib/tracing";

export type GetRecentTracksResult =
  | { status: "ok"; tracks: RecentTrack[] }
  | { status: "error"; error: string };

export async function getRecentTracks(): Promise<GetRecentTracksResult> {
  "use cache";
  return inCacheFill("getRecentTracks", async () => {
    try {
      const tracks = await recentPlays(5);
      // A few rows from Turso, so it rereads often rather than add a minute to the sync's.
      cacheLife({ stale: 15, revalidate: 15, expire: 15 });
      return { status: "ok", tracks };
    } catch (err) {
      cacheLife("seconds");
      log.error(
        { err, action: "getRecentTracks" },
        "Error fetching recent tracks",
      );
      return { status: "error", error: "Failed to fetch recent tracks" };
    }
  });
}

export async function refreshRecentTracks(): Promise<void> {
  refresh();
}

type Ranked<T> = T & { rank: number };

export type TopTrack = Ranked<Played>;

export type GetTopTracksResult =
  | { status: "ok"; tracks: TopTrack[] }
  | { status: "error"; error: string };

function historyDay(value: string, now: Date): Day {
  const day = inHistory(value, localDay(now));
  if (day === undefined) throw new Error(`Not a day of the history: ${value}`);
  return day;
}

/** A period until now, or a calendar month as "YYYY-MM". */
export type Span = Period | Month;

/** What a span's top lists count: a period's chart until now, or the month from its first day of the history. */
function spanRange(span: Span, now: Date) {
  if (isValidPeriod(span)) {
    return { from: periodStart(span, now), to: now };
  }
  // Server actions take any string, and each one is its own cache entry.
  historyDay(firstOfMonth(span), now);
  return monthRange(span);
}

// A list reads every play in its span, and Turso bills rows read, so the longer ones are read once a day.
function cacheTopList(span: Span, to: Date, now: Date) {
  if (cacheSettled(to.getTime(), now)) return;
  if (!isValidPeriod(span) || span === "7day" || span === "1month") {
    cacheLife("hours");
  } else cacheUntil(nextMidnight(now).getTime(), now);
}

async function topIn<T>(
  span: Span,
  top: (from: Date, to: Date) => Promise<T>,
): Promise<T> {
  const now = new Date();
  const { from, to } = spanRange(span, now);
  const result = await top(from, to);
  cacheTopList(span, to, now);
  return result;
}

const ranked = <T>(items: readonly T[]): Ranked<T>[] =>
  items.map((item, index) => ({ ...item, rank: index + 1 }));

export async function getTopTracks(span: Span): Promise<GetTopTracksResult> {
  "use cache: remote";
  return inCacheFill("getTopTracks", async () => {
    try {
      const tracks = ranked(
        await topIn(span, (from, to) => topPlayed("track", from, to, TOP_LIST)),
      );
      return { status: "ok", tracks };
    } catch (err) {
      cacheLife("seconds");
      log.error({ err, action: "getTopTracks" }, "Error fetching top tracks");
      return { status: "error", error: "Failed to fetch top tracks" };
    }
  });
}

export type TopArtist = Ranked<ChartItem>;

export type GetTopArtistsResult =
  | { status: "ok"; artists: TopArtist[] }
  | { status: "error"; error: string };

export async function getTopArtists(span: Span): Promise<GetTopArtistsResult> {
  "use cache: remote";
  return inCacheFill("getTopArtists", async () => {
    try {
      const artists = ranked(
        await topIn(span, (from, to) => topArtists(from, to, TOP_LIST)),
      );
      return { status: "ok", artists };
    } catch (err) {
      cacheLife("seconds");
      log.error({ err, action: "getTopArtists" }, "Error fetching top artists");
      return { status: "error", error: "Failed to fetch top artists" };
    }
  });
}

export type TopAlbum = Ranked<Played> & AlbumInfo;

export type GetTopAlbumsResult =
  | { status: "ok"; albums: TopAlbum[] }
  | { status: "error"; error: string };

// Last.fm alone knows an album's cover and page, and they rarely change.
async function getAlbumInfo(artist: string, album: string): Promise<AlbumInfo> {
  "use cache: remote";

  try {
    const info = await bulk(() => albumGetInfo(artist, album));
    cacheLife("days");
    return info;
  } catch (err) {
    cacheLife("minutes");
    log.warn({ err, artist, album }, "Error fetching album info");
    return { url: albumUrl(artist, album), cover: undefined };
  }
}

// Cached apart from the covers, so one Last.fm can't describe retries without rereading the plays.
async function getTopAlbumPlays(span: Span): Promise<Played[] | undefined> {
  "use cache: remote";
  return inCacheFill("getTopAlbumPlays", async () => {
    try {
      return await topIn(span, (from, to) =>
        topPlayed("album", from, to, TOP_ALBUMS),
      );
    } catch (err) {
      cacheLife("seconds");
      log.error({ err, action: "getTopAlbums" }, "Error fetching top albums");
      return undefined;
    }
  });
}

export async function getTopAlbums(span: Span): Promise<GetTopAlbumsResult> {
  "use cache";

  const top = await getTopAlbumPlays(span);
  if (!top) {
    // Next refuses a nested short cache under an outer one without its own.
    cacheLife("seconds");
    return { status: "error", error: "Failed to fetch top albums" };
  }
  // Lasts as long as the list and its covers do.
  const albums = await Promise.all(
    ranked(top).map(async (album) => ({
      ...album,
      ...(await getAlbumInfo(album.artist, album.name)),
    })),
  );
  return { status: "ok", albums };
}

export interface ScrobbleCount {
  label: string;
  count: number;
  // Still under way, so its count is partial.
  current: boolean;
}

export type GetScrobblesResult =
  | { status: "ok"; scrobbles: ScrobbleCount[] }
  | { status: "error"; error: string };

const chartEnd = (buckets: readonly { to: Date }[]) =>
  Math.max(...buckets.map(({ to }) => to.getTime()));

type Settled<T> =
  | { status: "ok"; data: T }
  | { status: "error"; error: string };

// An ended bar only changes by a late scrobble, and none arrive past LATE_MS.
function cacheEnded(end: number, now: Date) {
  if (end + LATE_MS <= now.getTime()) cacheLife("max");
  else cacheLife("days");
}

// An error thrown in a nested cache fails the prerender, so it's returned for the chart to throw.
async function settle<T>(
  request: () => Promise<T>,
  to: Date,
): Promise<Settled<T>> {
  try {
    const data = await request();
    cacheEnded(to.getTime(), new Date());
    return { status: "ok", data };
  } catch (err) {
    cacheLife("seconds");
    return {
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

async function endedCount(from: Date, to: Date) {
  "use cache: remote";
  return settle(() => countScrobbles(from, to), to);
}

async function endedTopArtist(from: Date, to: Date) {
  "use cache: remote";
  return settle(() => topArtist(from, to), to);
}

/** Caches what ended at `end` once it has settled, and says whether it had. */
function cacheSettled(end: number, now: Date) {
  const settled = hasSettled(end, now);
  if (settled) cacheEnded(end, now);
  return settled;
}

async function inBucket<T>(
  { from, to }: { from: Date; to: Date },
  now: Date,
  fresh: (from: Date, to: Date) => Promise<T>,
  ended: (from: Date, to: Date) => Promise<Settled<T>>,
): Promise<T> {
  if (!hasSettled(to.getTime(), now)) return fresh(from, to);
  const settled = await ended(from, to);
  if (settled.status === "error") throw new Error(settled.error);
  return settled.data;
}

// A chart that has settled only changes by a late scrobble; one still under way regenerates as a bar ends.
function cacheChart(buckets: readonly { to: Date }[], now: Date) {
  const end = chartEnd(buckets);
  if (!cacheSettled(end, now))
    cacheUntil(end > now.getTime() ? end : end + SETTLE_MS, now, 3600);
}

async function countBuckets(
  bucketsAt: (now: Date) => readonly ScrobbleBucket[],
  action: string,
): Promise<GetScrobblesResult> {
  return inCacheFill(action, async () => {
    try {
      const now = new Date();
      const buckets = bucketsAt(now);
      const scrobbles = await Promise.all(
        buckets.map(async (bucket) => ({
          label: bucket.label,
          count: await inBucket(bucket, now, countScrobbles, endedCount),
          current: bucket.to > now,
        })),
      );
      cacheChart(buckets, now);
      return { status: "ok", scrobbles };
    } catch (err) {
      cacheLife("seconds");
      log.error({ err, action }, "Error fetching scrobbles");
      return { status: "error", error: "Failed to fetch scrobbles" };
    }
  });
}

export async function getScrobbles(
  period: Period,
): Promise<GetScrobblesResult> {
  "use cache";
  return countBuckets((now) => periodBuckets(period, now), "getScrobbles");
}

/** Every month's scrobbles since the first. */
export async function getScrobbleMonths(): Promise<GetScrobblesResult> {
  "use cache";
  return countBuckets(monthBuckets, "getScrobbleMonths");
}

/** The scrobbles on each day of a "YYYY-MM" month, up to today. */
export async function getDailyScrobbles(
  month: Month,
): Promise<GetScrobblesResult> {
  "use cache";
  return countBuckets(
    // Server actions take any string, and each one is its own cache entry.
    (now) => monthDayBuckets(historyDay(firstOfMonth(month), now), now),
    "getDailyScrobbles",
  );
}

export interface BucketTopArtist {
  label: string;
  // Undefined for a bucket without scrobbles.
  artist: ChartItem | undefined;
}

export type GetTopArtistByBucketResult =
  | { status: "ok"; buckets: BucketTopArtist[] }
  | { status: "error"; error: string };

export async function getTopArtistByBucket(
  period: Period,
): Promise<GetTopArtistByBucketResult> {
  "use cache";
  return inCacheFill("getTopArtistByBucket", async () => {
    try {
      const now = new Date();
      const buckets = periodBuckets(period, now);
      const artists = await Promise.all(
        buckets.map(async (bucket) => ({
          label: bucket.label,
          artist: await inBucket(bucket, now, topArtist, endedTopArtist),
        })),
      );
      cacheChart(buckets, now);
      return { status: "ok", buckets: artists };
    } catch (err) {
      cacheLife("seconds");
      log.error(
        { err, action: "getTopArtistByBucket", period },
        "Error fetching top artist by bucket",
      );
      return { status: "error", error: "Failed to fetch top artist by bucket" };
    }
  });
}

export interface OnThisDay {
  date: string;
  // Newest first.
  years: DayInYear[];
}

export type GetOnThisDayResult =
  | { status: "ok"; days: OnThisDay }
  | { status: "error"; error: string };

export async function getOnThisDay(): Promise<GetOnThisDayResult> {
  "use cache: remote";
  return inCacheFill("getOnThisDay", async () => {
    try {
      const now = new Date();
      const years = await yearsOnThisDay(now);
      // Every year shown has ended, so only the date changing can change them.
      cacheUntil(nextMidnight(now).getTime(), now);
      return { status: "ok", days: { date: dayLabel.format(now), years } };
    } catch (err) {
      cacheLife("seconds");
      log.error({ err, action: "getOnThisDay" }, "Error fetching on this day");
      return { status: "error", error: "Failed to fetch on this day" };
    }
  });
}

export type DayPlay = {
  name: string;
  artist: string;
  // Stockholm's wall clock, like "16:27".
  time: string;
};

export type GetDayPlaysResult =
  | { status: "ok"; plays: DayPlay[] }
  | { status: "error"; error: string };

/** What played on a "YYYY-MM-DD" Stockholm date, oldest first. */
export async function getDayPlays(date: Day): Promise<GetDayPlaysResult> {
  "use cache: remote";
  return inCacheFill("getDayPlays", async () => {
    try {
      const now = new Date();
      const to = dayStart(historyDay(date, now), 1);
      const played = await playsIn(dayStart(date), to);
      if (!cacheSettled(to.getTime(), now)) cacheLife("minutes");
      return {
        status: "ok",
        plays: played.map(({ track, artist, playedAt }) => ({
          name: track,
          artist,
          time: timeOfDay(playedAt),
        })),
      };
    } catch (err) {
      cacheLife("seconds");
      log.error(
        { err, action: "getDayPlays", date },
        "Error fetching day plays",
      );
      return { status: "error", error: "Failed to fetch the day's plays" };
    }
  });
}
