import type { SpanProcessor } from "@opentelemetry/sdk-trace-base";

// Last.fm takes its key in the query string, and fetch spans record the whole URL.
const SECRET_PARAM = /([?&]api_key=)[^&]*/g;

function redact(text: string) {
  return text.replace(SECRET_PARAM, "$1REDACTED");
}

export const redactSecrets: SpanProcessor = {
  onStart(span) {
    span.updateName(redact(span.name));
    const url = span.attributes["http.url"];
    if (typeof url === "string") span.setAttribute("http.url", redact(url));
  },
  onEnd() {},
  forceFlush: async () => {},
  shutdown: async () => {},
};
