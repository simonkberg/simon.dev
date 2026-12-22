import "server-only";
import { z } from "zod";

import { channel } from "@/lib/channel";
import { query } from "@/lib/database";
import { ExpiringNames } from "@/lib/ExpiringNames";
import { getGlobal } from "@/lib/global";
import { log } from "@/lib/log";
import { LruMap } from "@/lib/LruMap";
import type { Username } from "@/lib/session";

// The input pings every 2s while its text changes, so a typist outlasts one late ping.
const TYPING_MS = 4_000;
// Kept in memory rather than with rateLimit, which would cost a write per ping.
const PING_MIN_MS = 1_000;

const typingChannel = channel(
  "site_typing",
  z.object({ username: z.string(), typing: z.boolean() }),
);

type Listener = (typing: readonly string[]) => void;

type SiteTyping = {
  listeners: Set<Listener>;
  typists: ExpiringNames;
  pinged: LruMap<string, number>;
};

// Kept only in memory, each replica hearing every ping: a typist is gone in seconds anyway.
const siteTyping = () =>
  getGlobal<SiteTyping>("site-typing", () => {
    const listeners = new Set<Listener>();
    const typists = new ExpiringNames(TYPING_MS);
    const publish = () => {
      const names = typists.names();
      for (const listener of listeners) listener(names);
    };
    typingChannel.listen(({ username, typing }) => {
      if (typing) typists.add(username, publish);
      else typists.delete(username, publish);
    });
    return { listeners, typists, pinged: new LruMap(1000) };
  });

/** Marks `username` as typing for a few seconds, on every replica. */
export async function setTyping(username: Username): Promise<void> {
  const { pinged } = siteTyping();
  const now = Date.now();
  if (now - (pinged.get(username) ?? 0) < PING_MIN_MS) return;
  pinged.set(username, now);
  try {
    await query(typingChannel.notification({ username, typing: true }));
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
    await query(typingChannel.notification({ username, typing: false }));
  } catch (err) {
    log.warn({ err }, "Failed to stop typing");
  }
}

/** Tells `listener` which site visitors are typing now and on every change. */
export function subscribeToSiteTyping(listener: Listener): () => void {
  const { listeners, typists } = siteTyping();
  listeners.add(listener);
  listener(typists.names());
  return () => listeners.delete(listener);
}
