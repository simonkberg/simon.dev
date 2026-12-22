import "server-only";
import { z } from "zod";

import { listen } from "@/lib/database";
import { log } from "@/lib/log";

/** A Postgres channel for telling every replica, the sender included, of a change. */
export function channel<T>(name: string, message: z.ZodType<T>) {
  return {
    /** A statement that sends the message once its transaction commits. */
    notification: (sent: T) => ({
      sql: "SELECT pg_notify($1, $2)",
      args: [name, JSON.stringify(sent)],
      rows: z.unknown(),
    }),

    /** Listens for good. What is sent while disconnected is lost, so `onListen` runs on each connect. */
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
