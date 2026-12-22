// @vitest-environment node

import { beforeEach, expect, it, vi } from "bun:test";

import { z } from "zod";

import { listen, query } from "@/lib/database";
import { log } from "@/lib/log";
import { postgresBeforeEach, selectRows } from "@/mocks/postgres";

import { channel } from "./channel";

vi.mock(import("@/lib/database"), async () =>
  (await import("@/mocks/postgres")).mockDatabase(),
);

const postgres = postgresBeforeEach(query);

const news = channel("news", z.object({ n: z.number() }));
const onMessage = vi.fn();

beforeEach(() => {
  onMessage.mockReset();
});

const listening = () =>
  new Promise<void>((resolve) => {
    news.listen(onMessage, resolve);
  });

it("sends messages to its listeners", async () => {
  await listening();

  await query(news.notification({ n: 1 }));

  expect(onMessage).toHaveBeenCalledExactlyOnceWith({ n: 1 });
});

it("logs a message it can't read, and hears the next", async () => {
  await listening();

  await selectRows(postgres(), `SELECT pg_notify('news', '{"n":"one"}')`);
  await query(news.notification({ n: 2 }));

  expect(onMessage).toHaveBeenCalledExactlyOnceWith({ n: 2 });
  expect(log.warn).toHaveBeenCalledWith(
    { err: expect.any(z.ZodError), channel: "news" },
    "Failed to handle a notification",
  );
});

it("logs when it can't listen", async () => {
  const err = new Error("no database");
  vi.mocked(listen).mockRejectedValueOnce(err);

  news.listen(onMessage);

  await vi.waitFor(() =>
    expect(log.error).toHaveBeenCalledWith(
      { err, channel: "news" },
      "Failed to listen to Postgres",
    ),
  );
});
