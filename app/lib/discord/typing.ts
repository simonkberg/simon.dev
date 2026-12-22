import "server-only";
import { BOT_USERNAME } from "@/lib/anthropic";
import { ExpiringNames } from "@/lib/ExpiringNames";

import { type GatewayEvent, getBotUserId } from "./gateway";
import { displayName, sitePost } from "./schemas";
import { gatewayTracker } from "./tracker";

// Discord's own indicator lasts this long, or until the typist posts.
const TYPING_MS = 10_000;

// Keyed by name rather than Discord user, since the bot posts for every site visitor too.
function apply(
  typists: ExpiringNames,
  event: GatewayEvent,
  publish: () => void,
): void {
  switch (event.t) {
    case "TYPING_START": {
      const { user_id, member } = event.d;
      // The bot only types while simon-bot composes a reply.
      const name =
        user_id === getBotUserId()
          ? BOT_USERNAME
          : member && displayName(member.user, member);
      if (name) typists.add(name, publish);
      return;
    }
    case "MESSAGE_CREATE": {
      const { member, ...message } = event.d;
      const name =
        sitePost(message)?.username ?? displayName(message.author, member);
      if (name) typists.delete(name, publish);
    }
  }
}

const typing = gatewayTracker("typing", () => new ExpiringNames(TYPING_MS), {
  apply,
  names: (typists) => typists.names(),
});

/** Tells `listener` who is typing in Discord now and on every change, by chat name. */
export const subscribeToTyping = typing.subscribe;
