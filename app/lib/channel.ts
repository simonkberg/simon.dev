import "server-only";
import { z } from "zod";

import { listen } from "@/lib/database";
import { log } from "@/lib/log";

/** Tells every replica, the sender included, of a change. */
export function channel<T>(name: string, message: z.ZodType<T>) {
  return {
    notification: (sent: T) => ({
      sql: "SELECT pg_notify($1, $2)",
      args: [name, JSON.stringify(sent)],
      rows: z.unknown(),
    }),

    /** Runs `onListen` on each connect, since what is sent while disconnected is lost. */
    listen(onMessage: (message: T) => void, onListen?: () => void): void {
      const onNotify = (payload: string) => {
        try {
          onMessage(message.parse(JSON.parse(payload)));
        } catch (err) {
          // The driver would swallow it, such as another version's message during a deploy.
          log.warn({ err, channel: name }, "Failed to handle a notification");
        }
      };
      listen(name, onNotify, onListen).catch((err: unknown) => {
        log.error({ err, channel: name }, "Failed to listen to Postgres");
      });
    },
  };
}
