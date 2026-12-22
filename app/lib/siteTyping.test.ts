// @vitest-environment node

import { beforeEach, describe, expect, it, vi } from "vitest";

import { query } from "@/lib/database";
import { log } from "@/lib/log";
import { notification } from "@/lib/notification";
import type { Username } from "@/lib/session";
import { failQuery, postgresBeforeEach } from "@/mocks/postgres";

import { setTyping, stopTyping, subscribeToSiteTyping } from "./siteTyping";

vi.mock(import("@/lib/database"), async () =>
  (await import("@/mocks/postgres")).mockDatabase(),
);

const alice = "alice" as Username;

const postgres = postgresBeforeEach(query);

// Stands in for a ping that reached the other replica.
async function typingElsewhere(username: string) {
  await postgres()(
    notification("site_typing", JSON.stringify({ username, typing: true })),
  );
}

const settle = () => vi.advanceTimersByTimeAsync(0);

async function subscribe() {
  const listener = vi.fn();
  const unsubscribe = subscribeToSiteTyping(listener);
  await settle();
  return { listener, unsubscribe };
}

describe("siteTyping", () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: 1_000_000 });
  });

  it("tells a listener who types on either replica", async () => {
    const { listener } = await subscribe();
    await typingElsewhere("bob");
    expect(listener).toHaveBeenLastCalledWith(["bob"]);

    await setTyping(alice);

    expect(listener).toHaveBeenLastCalledWith(["alice", "bob"]);
  });

  it("tells a new listener who is typing already, and an old one nothing", async () => {
    const { listener: first, unsubscribe } = await subscribe();
    await setTyping(alice);
    unsubscribe();
    first.mockClear();

    const { listener: second } = await subscribe();
    await typingElsewhere("bob");

    expect(second.mock.calls).toEqual([[["alice"]], [["alice", "bob"]]]);
    expect(first).not.toHaveBeenCalled();
  });

  it("keeps a typist 4s after their last ping, telling only of changes", async () => {
    const { listener } = await subscribe();
    await setTyping(alice);
    await vi.advanceTimersByTimeAsync(2_000);
    await setTyping(alice);

    await vi.advanceTimersByTimeAsync(3_999);
    expect(listener.mock.calls).toEqual([[[]], [["alice"]]]);
    await vi.advanceTimersByTimeAsync(1);

    expect(listener).toHaveBeenLastCalledWith([]);
  });

  it("takes one ping a second", async () => {
    await setTyping(alice);
    await vi.advanceTimersByTimeAsync(500);

    await setTyping(alice);

    expect(query).toHaveBeenCalledOnce();
  });

  it("drops a typist whose post landed, and takes their next ping at once", async () => {
    const { listener } = await subscribe();
    await setTyping(alice);

    await stopTyping(alice);
    expect(listener).toHaveBeenLastCalledWith([]);
    await setTyping(alice);

    expect(listener).toHaveBeenLastCalledWith(["alice"]);
  });

  it("takes the next ping at once after one fails to send", async () => {
    const { listener } = await subscribe();
    vi.mocked(query).mockImplementationOnce(failQuery(postgres(), "SELECT"));
    await expect(setTyping(alice)).rejects.toThrow("boom");

    await setTyping(alice);

    expect(listener).toHaveBeenLastCalledWith(["alice"]);
  });

  it("logs a failed stop rather than throw", async () => {
    vi.mocked(query).mockImplementation(failQuery(postgres(), "SELECT"));

    await stopTyping(alice);

    expect(log.warn).toHaveBeenCalledWith(
      { err: new Error("boom") },
      "Failed to stop typing",
    );
  });
});
