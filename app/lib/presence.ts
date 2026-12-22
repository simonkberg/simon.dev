import "server-only";
import { z } from "zod";

import { channel } from "@/lib/channel";
import { batch, type Statement } from "@/lib/database";
import { getGlobal } from "@/lib/global";
import { log } from "@/lib/log";
import type { Username } from "@/lib/session";
import { inBackgroundSpan } from "@/lib/tracing";

const HEARTBEAT_MS = 15_000;
// Three heartbeats, so one slow request doesn't drop anyone.
const EXPIRY_MS = 45_000;

// Which replica had a stream come or go.
const presenceChannel = channel("presence", z.string());

type Listener = (here: readonly string[]) => void;

type Presence = {
  replica: string;
  // Stream id to username, for the streams this replica holds.
  streams: Map<string, string>;
  // Streams that closed, kept until a heartbeat takes their rows out.
  left: Set<string>;
  // Whether a stream came or went since the last heartbeat, so the other replicas should look.
  changed: boolean;
  listeners: Set<Listener>;
  here: readonly string[];
  timer?: NodeJS.Timeout;
  beating: boolean;
  again: boolean;
};

// One row per stream, so a visitor's tabs and reloads come and go on their own.
// Each replica sees only its own streams, so the database holds everyone's.
const presence = () =>
  getGlobal<Presence>("presence", () => {
    const state: Presence = {
      replica: crypto.randomUUID(),
      streams: new Map(),
      left: new Set(),
      changed: false,
      listeners: new Set(),
      here: [],
      beating: false,
      again: false,
    };
    const look = () => {
      if (state.timer) void heartbeat(state);
    };
    presenceChannel.listen((replica) => {
      if (replica !== state.replica) look();
    }, look);
    return state;
  });

function publish(state: Presence, here: readonly string[]): void {
  if (here.join("\n") === state.here.join("\n")) return;
  state.here = here;
  for (const listener of state.listeners) listener(here);
}

const visitorSchema = z
  .object({ username: z.string() })
  .transform(({ username }) => username);

// Writes this replica's streams in one batch, so a stream's upserts and delete land in order.
// Upserts, so a row that expired while heartbeats failed comes back.
async function beat(state: Presence): Promise<void> {
  const now = Date.now();
  const left = new Set(state.left);
  const { changed } = state;
  state.changed = false;
  const writes: Statement[] = [
    {
      sql: `INSERT INTO presence (stream, username, seen_at)
            SELECT stream, username, $1 FROM unnest($2::text[], $3::text[]) AS s (stream, username)
            ON CONFLICT (stream) DO UPDATE SET seen_at = excluded.seen_at`,
      args: [now, [...state.streams.keys()], [...state.streams.values()]],
    },
    { sql: "DELETE FROM presence WHERE stream = ANY($1)", args: [[...left]] },
    {
      sql: "DELETE FROM presence WHERE seen_at <= $1",
      args: [now - EXPIRY_MS],
    },
  ];
  if (changed) writes.push(presenceChannel.notification(state.replica));
  try {
    const results = await batch([
      ...writes,
      {
        sql: "SELECT DISTINCT username FROM presence ORDER BY username",
        rows: visitorSchema,
      },
    ]);
    const { rows } = results.at(-1)!;
    for (const stream of left) state.left.delete(stream);
    if (state.listeners.size > 0) {
      publish(state, rows);
    } else if (state.left.size === 0) {
      clearInterval(state.timer);
      state.timer = undefined;
      state.here = [];
    }
  } catch (err) {
    state.changed ||= changed;
    log.warn({ err }, "Presence heartbeat failed");
  }
}

// A heartbeat asked for while one runs follows it, rather than racing it.
async function heartbeat(state: Presence): Promise<void> {
  if (state.beating) {
    state.again = true;
    return;
  }
  state.beating = true;
  do {
    state.again = false;
    await inBackgroundSpan("presence heartbeat", () => beat(state));
  } while (state.again);
  state.beating = false;
}

/** Counts `username` as here until the stream leaves, and tells `listener` who is here now and on every change. */
export function joinPresence(
  username: Username | undefined,
  listener: Listener,
): () => void {
  const state = presence();
  const stream = crypto.randomUUID();
  state.listeners.add(listener);
  listener(state.here);
  if (username) {
    state.streams.set(stream, username);
    state.changed = true;
  }
  // Someone without a name changes nothing, and is told on the next beat if one is running.
  if (username || !state.timer) void heartbeat(state);
  state.timer ??= setInterval(
    () => void heartbeat(state),
    HEARTBEAT_MS,
  ).unref();

  return () => {
    state.listeners.delete(listener);
    if (!state.streams.delete(stream)) return;
    state.left.add(stream);
    state.changed = true;
    void heartbeat(state);
  };
}
