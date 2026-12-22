import "server-only";
import { z } from "zod";

import { config } from "@/config";
import { batch, query, type Statement } from "@/lib/database";
import { type Day, localDay } from "@/lib/dates";
import { getGlobal, repeat } from "@/lib/global";
import {
  bulk,
  type PlayedTrack,
  type PlayingTrack,
  type RecentTrack,
  userGetLovedTracks,
  userGetScrobbles,
} from "@/lib/lastfm";
import { type Group, top } from "@/lib/listeningQuery";
import { tryLock } from "@/lib/locks";
import { log } from "@/lib/log";
import { sameDayBuckets } from "@/lib/scrobbleBuckets";
import { epochMs } from "@/lib/sql";
import { inBackgroundSpan } from "@/lib/tracing";

const PAGE = 200;
const LOVED_PAGE = 1000;
const SYNC_MS = 60_000;
// Often enough that a track's scrobble and the next one playing show up soon after it ends.
const PLAYING_SYNC_MS = 15_000;
// Last.fm can list nothing playing between tracks, before the last one's scrobble arrives.
const PLAYING_GRACE_MS = 2 * 60_000;
// Outlasts a sync, so the replica holding it keeps it from one to the next.
const LOCK_TTL_MS = 3 * 60_000;
const LOCK_NAME = "scrobbles";
// Long enough to backfill in bulk, short enough that new scrobbles still arrive each minute.
const BACKFILL_SLICE_MS = 50_000;
// Last.fm takes scrobbles up to two weeks old, so an offline player's arrive late.
export const LATE_MS = 14 * 24 * 60 * 60_000;

// A scrobble can land a while after its track, so a bar that just ended is still fetched with the chart.
export const SETTLE_MS = 60 * 60 * 1000;

export const hasSettled = (end: number, now: Date) =>
  end + SETTLE_MS <= now.getTime();

type Page = Awaited<ReturnType<typeof userGetScrobbles>>;
type Tracks = Page["tracks"];

type State = {
  owner: string;
  backfilled: boolean;
  drift: number;
  playingAt: number;
  checkedAt: number;
};

function state(): State {
  return getGlobal("scrobble-sync", () => ({
    owner: crypto.randomUUID(),
    backfilled: false,
    drift: 0,
    playingAt: 0,
    checkedAt: 0,
  }));
}

function fetchPage(params: {
  from: Date;
  to: Date;
  page?: number;
  limit?: number;
}) {
  return bulk(() =>
    userGetScrobbles(config.lastfmUsername, { limit: PAGE, ...params }),
  );
}

async function store(tracks: Tracks): Promise<void> {
  if (tracks.length === 0) return;
  await query({
    sql: `INSERT INTO scrobbles (played_at, artist, track, album)
     SELECT * FROM unnest($1::bigint[], $2::text[], $3::text[], $4::text[])
     ON CONFLICT DO NOTHING`,
    args: [
      tracks.map(({ playedAt }) => playedAt.getTime()),
      tracks.map(({ artist }) => artist),
      tracks.map(({ name }) => name),
      tracks.map(({ album }) => album),
    ],
  });
}

async function storeNowPlaying(track: Page["nowPlaying"]): Promise<void> {
  if (!track) {
    await query({ sql: "DELETE FROM now_playing" });
    return;
  }
  await query({
    sql: `INSERT INTO now_playing (id, artist, track, album, until)
     VALUES (1, $1, $2, $3, $4)
     ON CONFLICT (id) DO UPDATE SET artist = excluded.artist, track = excluded.track,
       album = excluded.album, until = excluded.until`,
    // A sync that stopped leaves its row behind, so it lasts only as long as a sync could still renew it.
    args: [track.artist, track.name, track.album, Date.now() + LOCK_TTL_MS],
  });
}

const edgeSchema = z.object({ played_at: z.number().nullable() });

async function storedEdge(edge: "MIN" | "MAX"): Promise<number | undefined> {
  const { rows } = await query({
    sql: `SELECT ${edge}(played_at) AS played_at FROM scrobbles`,
    rows: edgeSchema,
  });
  return rows[0]?.played_at ?? undefined;
}

const toSecond = (ms: number) => ms - (ms % 1000);

/** Stores a range's pages oldest first, so one cut short leaves no gap below the newest stored. */
async function refetch(range: { from: Date; to: Date }): Promise<void> {
  const first = await fetchPage(range);
  for (let page = Math.ceil(first.total / PAGE); page > 1; page--) {
    await store((await fetchPage({ ...range, page })).tracks);
  }
  await store(first.tracks);
}

const playedLately = (current: State, now: number) =>
  now - current.playingAt < PLAYING_GRACE_MS;

// While a track plays, syncs between these check only what plays and what follows the newest stored.
function checkDue(current: State, now: number): boolean {
  return !playedLately(current, now) || now - current.checkedAt >= SYNC_MS;
}

async function catchUp(current: State, due: boolean): Promise<void> {
  const newest = await storedEdge("MAX");
  if (newest === undefined) return;
  // A fixed `to`, so scrobbles arriving meanwhile don't shift the pages.
  const to = toSecond(Date.now());
  const from = Math.min(newest, toSecond(to - LATE_MS));
  const window = { from: new Date(from), to: new Date(to) };
  const countStored = () => countScrobbles(window.from, window.to);
  // Two, in case the track playing now takes one of the places.
  const {
    total,
    tracks: [latest],
    nowPlaying,
  } = await fetchPage({ ...window, limit: 2 });
  // Between checks, a late scrobble with an older time waits for the next one.
  const arrived = latest !== undefined && latest.playedAt.getTime() > newest;
  if ((due || arrived) && total - (await countStored()) !== current.drift) {
    // New scrobbles usually all follow the newest stored, so those come first.
    await refetch({ from: new Date(newest), to: window.to });
    if (total - (await countStored()) !== current.drift) {
      await refetch(window);
      // What a refetch can't settle, like a same-second repeat or a deletion, so it isn't refetched each minute.
      current.drift = total - (await countStored());
    }
  }
  // After the scrobbles, so a track stops playing only once it's listed as played.
  await storeNowPlaying(nowPlaying);
  if (nowPlaying) current.playingAt = Date.now();
}

function fetchLovedPage(page: number) {
  return bulk(() =>
    userGetLovedTracks(config.lastfmUsername, { limit: LOVED_PAGE, page }),
  );
}

async function lovedTracks() {
  const { totalPages, tracks } = await fetchLovedPage(1);
  for (let page = 2; page <= totalPages; page++) {
    tracks.push(...(await fetchLovedPage(page)).tracks);
  }
  return tracks;
}

const loveSchema = z.object({
  artist: z.string(),
  track: z.string(),
  lovedAt: z.number(),
});

type Love = z.infer<typeof loveSchema>;

const loveKey = ({ artist, track, lovedAt }: Love) =>
  JSON.stringify([artist, track, lovedAt]);

function missingFrom(loves: Love[], others: Love[]): Love[] {
  const keys = new Set(others.map(loveKey));
  return loves.filter((love) => !keys.has(loveKey(love)));
}

// Last.fm lists every loved track, so an unloved one goes too; only what changed is written.
async function syncLoved(): Promise<void> {
  const [tracks, { rows: stored }] = await Promise.all([
    lovedTracks(),
    query({
      sql: 'SELECT artist, track, loved_at AS "lovedAt" FROM loved',
      rows: loveSchema,
    }),
  ]);
  const listed = tracks.map(({ artist, name, lovedAt }) => ({
    artist,
    track: name,
    lovedAt: lovedAt.getTime(),
  }));
  const removed = missingFrom(stored, listed);
  const writes: Statement[] = [];
  if (removed.length > 0) {
    writes.push({
      sql: `DELETE FROM loved USING unnest($1::text[], $2::text[]) AS gone (artist, track)
       WHERE loved.artist = gone.artist AND loved.track = gone.track`,
      args: [
        removed.map(({ artist }) => artist),
        removed.map(({ track }) => track),
      ],
    });
  }
  const added = missingFrom(listed, stored);
  if (added.length > 0) {
    writes.push({
      sql: `INSERT INTO loved (artist, track, loved_at)
       SELECT * FROM unnest($1::text[], $2::text[], $3::bigint[])
       ON CONFLICT DO NOTHING`,
      args: [
        added.map(({ artist }) => artist),
        added.map(({ track }) => track),
        added.map(({ lovedAt }) => lovedAt),
      ],
    });
  }
  if (writes.length === 0) return;
  await batch(writes);
  log.info(
    { added: added.length, removed: removed.length },
    "Synced loved tracks",
  );
}

/** Stores the page before `oldest`, and returns the oldest stored after it. */
async function backfillPage(
  oldest: number | undefined,
): Promise<number | undefined> {
  // `to` is exclusive: a second past the oldest keeps others played in its second.
  const { tracks } = await fetchPage({
    from: new Date(0),
    to: new Date((oldest ?? Date.now()) + 1000),
  });
  await store(tracks);
  return tracks.at(-1)?.playedAt.getTime() ?? oldest;
}

const countSchema = z.object({ count: z.number() });

/** Scrobbles played from `from` until `to`. */
export async function countScrobbles(from: Date, to: Date): Promise<number> {
  const { rows } = await query({
    sql: "SELECT COUNT(*) AS count FROM scrobbles WHERE played_at >= $1 AND played_at < $2",
    args: [from.getTime(), to.getTime()],
    rows: countSchema,
  });
  return Number(rows[0]?.count);
}

const playSchema = z.object({
  playedAt: epochMs,
  artist: z.string(),
  track: z.string(),
});

export type Play = z.infer<typeof playSchema>;

/** What played from `from` until `to`, oldest first. */
export async function playsIn(from: Date, to: Date): Promise<Play[]> {
  const { rows } = await query({
    sql: 'SELECT played_at AS "playedAt", artist, track FROM scrobbles WHERE played_at >= $1 AND played_at < $2 ORDER BY played_at, artist, track',
    args: [from.getTime(), to.getTime()],
    rows: playSchema,
  });
  return rows;
}

export type TopOfDay = Pick<Play, "artist" | "track"> & { plays: number };

export type DayInYear = { year: string; day: Day; count: number } & (
  | { top: TopOfDay }
  | { top?: never }
);

export type PlayedYear = Extract<DayInYear, { top: TopOfDay }>;

function mostPlayed(
  items: readonly string[],
): [item: string, count: number] | undefined {
  const counts = new Map<string, number>();
  for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
  // A map keeps first-seen order and sorting is stable, so ties go to the earliest.
  return [...counts].sort((a, b) => b[1] - a[1])[0];
}

// The day's most played artist and their most played track, earliest first on ties.
function topOfDay(played: readonly Play[]): TopOfDay | undefined {
  const [artist] = mostPlayed(played.map((play) => play.artist)) ?? [];
  const track = mostPlayed(
    played.filter((play) => play.artist === artist).map((play) => play.track),
  );
  return artist === undefined || track === undefined
    ? undefined
    : { artist, track: track[0], plays: track[1] };
}

/** Today's Stockholm date in each past year, newest first. */
export async function yearsOnThisDay(now: Date): Promise<DayInYear[]> {
  return await Promise.all(
    sameDayBuckets(now).map(async ({ label, from, to }) => {
      const played = await playsIn(from, to);
      return {
        year: label,
        day: localDay(from),
        count: played.length,
        top: topOfDay(played),
      };
    }),
  );
}

export type { PlayedTrack, PlayingTrack, RecentTrack };

const recentPlaySchema = z
  .object({
    played_at: epochMs.nullable(),
    artist: z.string(),
    track: z.string(),
    album: z.string(),
    loved: z.boolean(),
  })
  .transform(({ played_at, artist, track, album, loved }): RecentTrack => {
    const played = { name: track, artist, album, loved };
    return played_at === null
      ? { ...played, nowPlaying: true }
      : { ...played, nowPlaying: false, playedAt: played_at };
  });

/** What plays now, if a sync saw it lately, then the latest plays: `limit` in all, newest first. */
export async function recentPlays(limit: number): Promise<RecentTrack[]> {
  const { rows } = await query({
    sql: `SELECT r.played_at, r.artist, r.track, r.album, l.track IS NOT NULL AS loved
     FROM (
       SELECT NULL AS played_at, artist, track, album FROM now_playing WHERE until > $1
       UNION ALL
       (SELECT played_at, artist, track, album FROM scrobbles ORDER BY played_at DESC LIMIT $2)
     ) r
     LEFT JOIN loved l ON l.artist = r.artist AND l.track = r.track
     ORDER BY r.played_at DESC NULLS FIRST
     LIMIT $2`,
    args: [Date.now(), limit],
    rows: recentPlaySchema,
  });
  return rows;
}

export type ChartItem = { name: string; playcount: number };

/** How many a top list shows. */
export const TOP_LIST = 10;

export type Played = { name: string; artist: string; playcount: number };

/** The most played of a kind from `from` until `to`, ties by artist, then title. */
export async function topPlayed(
  kind: Group,
  from: Date,
  to: Date,
  limit: number,
): Promise<Played[]> {
  const played = await top({ from, to }, kind, limit);
  return played.map(({ artist, track, album, plays }) => ({
    // An artist is its own name.
    name: track ?? album ?? artist,
    artist,
    playcount: plays,
  }));
}

/** The most played artists from `from` until `to`, first by name on a tie. */
export async function topArtists(
  from: Date,
  to: Date,
  limit: number,
): Promise<ChartItem[]> {
  const artists = await topPlayed("artist", from, to, limit);
  // An artist is its own name.
  return artists.map(({ name, playcount }) => ({ name, playcount }));
}

export async function topArtist(
  from: Date,
  to: Date,
): Promise<ChartItem | undefined> {
  const [top] = await topArtists(from, to, 1);
  return top;
}

const nextSync = (current: State) =>
  playedLately(current, Date.now()) ? PLAYING_SYNC_MS : SYNC_MS;

/** Brings the mirror up to date and backfills for a while; resolves how long until the next sync. */
export async function syncScrobbles(): Promise<number> {
  const current = state();
  if (!(await tryLock(LOCK_NAME, current.owner, LOCK_TTL_MS))) return SYNC_MS;

  const now = Date.now();
  const due = checkDue(current, now);
  await catchUp(current, due);
  // Only once it succeeds, so a failed check is the next sync's to retry.
  if (due) current.checkedAt = now;
  if (current.backfilled) {
    // Once a minute, not between backfill pages; a failure leaves the scrobbles synced.
    if (due) {
      await syncLoved().catch((err: unknown) => {
        log.warn({ err }, "Failed to sync loved tracks");
      });
    }
    return nextSync(current);
  }

  const deadline = Date.now() + BACKFILL_SLICE_MS;
  let oldest = await storedEdge("MIN");
  while (!current.backfilled && Date.now() < deadline) {
    const reached = await backfillPage(oldest);
    // Not a short page: one can be short while a track plays, since Last.fm lists it in the page.
    current.backfilled = reached === oldest;
    oldest = reached;
  }
  log.info(
    { oldest: oldest === undefined ? undefined : new Date(oldest) },
    current.backfilled ? "Backfilled every scrobble" : "Backfilling scrobbles",
  );
  return current.backfilled ? nextSync(current) : 0;
}

/** Syncs on the replica holding the lock each minute, more often while a track plays, and back to back while backfilling. */
export function startScrobbleSync(): void {
  repeat("scrobble-sync-timer", () =>
    inBackgroundSpan("scrobble sync", syncScrobbles).catch((err: unknown) => {
      log.warn({ err }, "Failed to sync scrobbles");
      return SYNC_MS;
    }),
  );
}
