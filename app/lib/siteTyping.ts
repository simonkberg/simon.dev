import "server-only";
import { z } from "zod";

import { listen, query } from "@/lib/database";
import { getGlobal } from "@/lib/global";
import { log } from "@/lib/log";
import { LruMap } from "@/lib/LruMap";
import { notification } from "@/lib/notification";
import type { Username } from "@/lib/session";

// The input pings every 2s while its text changes, so a typist outlasts one late ping.
const TYPING_MS = 4_000;
// Kept in memory rather than with rateLimit, which would cost a write per ping.
const PING_MIN_MS = 1_000;
const CHANNEL = "site_typing";

type Listener = (typing: readonly string[]) => void;

type SiteTyping = {
  listeners: Set<Listener>;
  // Each typist's expiry, by name.
  timers: Map<string, NodeJS.Timeout>;
  pinged: LruMap<string, number>;
};

const messageSchema = z.object({ username: z.string(), typing: z.boolean() });
type Message = z.infer<typeof messageSchema>;

const names = (state: SiteTyping) => [...state.timers.keys()].toSorted();

function apply(state: SiteTyping, { username, typing }: Message): void {
  const was = state.timers.has(username);
  clearTimeout(state.timers.get(username));
  state.timers.delete(username);
  if (typing) {
    const stop = () => apply(state, { username, typing: false });
    state.timers.set(username, setTimeout(stop, TYPING_MS).unref());
  }
  if (was === typing) return;
  for (const listener of state.listeners) listener(names(state));
}

// Kept only in memory, each replica hearing every ping: a typist is gone in seconds anyway.
const siteTyping = () =>
  getGlobal<SiteTyping>("site-typing", () => {
    const state: SiteTyping = {
      listeners: new Set(),
      timers: new Map(),
      pinged: new LruMap(1000),
    };
    void listen(CHANNEL, (payload) =>
      apply(state, messageSchema.parse(JSON.parse(payload))),
    );
    return state;
  });

const send = (message: Message) =>
  query(notification(CHANNEL, JSON.stringify(message)));

/** Marks `username` as typing for a few seconds, on every replica. */
export async function setTyping(username: Username): Promise<void> {
  const { pinged } = siteTyping();
  const now = Date.now();
  if (now - (pinged.get(username) ?? 0) < PING_MIN_MS) return;
  pinged.set(username, now);
  try {
    await send({ username, typing: true });
  } catch (err) {
    // So the next ping retries rather than being throttled.
    pinged.delete(username);
    throw err;
  }
}

/** Ends `username`'s typing, as their post lands. Never throws, since the post matters more. */
export async function stopTyping(username: Username): Promise<void> {
  siteTyping().pinged.delete(username);
  try {
    await send({ username, typing: false });
  } catch (err) {
    log.warn({ err }, "Failed to stop typing");
  }
}

/** Tells `listener` which site visitors are typing now and on every change. */
export function subscribeToSiteTyping(listener: Listener): () => void {
  const state = siteTyping();
  state.listeners.add(listener);
  listener(names(state));
  return () => state.listeners.delete(listener);
}
