import type { HttpRequestEventMap, Interceptor } from "@mswjs/interceptors";
import { FetchInterceptor } from "@mswjs/interceptors/fetch/web";
import { WebSocketInterceptor } from "@mswjs/interceptors/WebSocket";
import { http, HttpResponse, passthrough } from "msw";
import { defineNetwork, InterceptorSource } from "msw/experimental";

if (process.env.NODE_ENV !== "test") {
  throw new Error("@/mocks/node should only be imported in test environment");
}

// msw/node patches Node's sockets, which Bun's fetch doesn't use, so this patches fetch itself.
const source = new InterceptorSource({
  interceptors: [
    new FetchInterceptor() as unknown as Interceptor<HttpRequestEventMap>,
    new WebSocketInterceptor(),
  ],
});

// The chat input fetches emoji shortcodes on focus and pings while a message is typed, and listening pages ask for
// simon-bot's commentary, so every chat and listening test would hit them.
export const server = defineNetwork({
  sources: [source],
  onUnhandledFrame: "error",
  context: { quiet: true },
  handlers: [
    // Satori loads its WebAssembly from a data URL, too long for MSW to match against a path.
    http.get(
      ({ request }) => request.url.startsWith("data:"),
      () => passthrough(),
    ),
    http.get("*/api/emoji", () => HttpResponse.json([])),
    http.get("*/api/commentary", () => new HttpResponse(null, { status: 404 })),
    http.post(
      "*/api/chat/typing",
      () => new HttpResponse(null, { status: 204 }),
    ),
  ],
});
