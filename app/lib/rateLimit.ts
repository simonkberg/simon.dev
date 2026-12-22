import "server-only";
import { z } from "zod";

import { batch, query } from "@/lib/database";
import { getGlobal } from "@/lib/global";
import { log } from "@/lib/log";
import { LruMap } from "@/lib/LruMap";

type RateLimitResult =
  | { success: true }
  | { success: false; retryAfterSeconds: number };

const KEY = "rate-limit-blocked";

// Per-process cache of over-limit keys, so a flood skips the database.
function blockedUntil(): LruMap<string, number> {
  return getGlobal(KEY, () => new LruMap(1000));
}

function rejected(reset: number, now: number): RateLimitResult {
  return {
    success: false,
    retryAfterSeconds: Math.max(1, Math.ceil((reset - now) / 1000)),
  };
}

// Each row carries its own expiry, so one prune is right for every window.
async function prune(): Promise<void> {
  try {
    await query({
      sql: "DELETE FROM rate_limits WHERE expires_at <= $1",
      args: [Date.now()],
    });
  } catch (err) {
    log.warn({ err }, "Failed to prune rate limits");
  }
}

const resetSchema = z.object({ reset: z.number().nullable() });

// Fails open: the limiter being down shouldn't take its caller down with it.
export async function rateLimit(
  key: string,
  { limit, windowMs }: { limit: number; windowMs: number },
): Promise<RateLimitResult> {
  const now = Date.now();

  const cached = blockedUntil().get(key);
  if (cached !== undefined && cached > now) return rejected(cached, now);

  try {
    const [{ rowsAffected }] = await batch(
      [
        {
          sql: `INSERT INTO rate_limits (key, expires_at)
         SELECT $1, $2::bigint
         WHERE (SELECT count(*) FROM rate_limits WHERE key = $1 AND expires_at > $3) < $4`,
          args: [key, now + windowMs, now, limit],
        },
      ],
      { lock: `rate_limits/${key}` },
    );
    if (rowsAffected > 0) {
      // Only inserts add rows, so only they need to clear out old ones.
      void prune();
      return { success: true };
    }

    const { rows } = await query({
      sql: "SELECT min(expires_at) AS reset FROM rate_limits WHERE key = $1 AND expires_at > $2",
      args: [key, now],
      rows: resetSchema,
    });
    // No row means the oldest expired since the insert: retry now.
    const reset = rows[0]?.reset ?? now;
    blockedUntil().set(key, reset);
    return rejected(reset, now);
  } catch (err) {
    log.warn({ err, key }, "Rate limiter failed");
    return { success: true };
  }
}
