import "server-only";
import { z } from "zod";

/** A statement that notifies a channel's listeners on every replica once its transaction commits. */
export const notification = (channel: string, payload: string) => ({
  sql: "SELECT pg_notify($1, $2)",
  args: [channel, payload],
  rows: z.unknown(),
});
