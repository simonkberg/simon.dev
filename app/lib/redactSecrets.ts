import { NoopSpanProcessor, type Span } from "@opentelemetry/sdk-trace-base";

// Last.fm takes its key in the query string, and fetch spans record the whole URL.
const SECRET_PARAM = /([?&]api_key=)[^&]*/g;

function redact(text: string) {
  return text.replace(SECRET_PARAM, "$1REDACTED");
}

class SecretRedactor extends NoopSpanProcessor {
  override onStart(span: Span) {
    if (span.name.includes("api_key=")) span.updateName(redact(span.name));
    const url = span.attributes["http.url"];
    if (typeof url === "string" && url.includes("api_key=")) {
      span.setAttribute("http.url", redact(url));
    }
  }
}

export const redactSecrets = new SecretRedactor();
