export async function register() {
  // Railway sets it once tracing is on, so dev and tests export nothing.
  if (process.env["OTEL_EXPORTER_OTLP_ENDPOINT"]) {
    const { registerOTel } = await import("@vercel/otel");
    const { redactSecrets } = await import("@/lib/redactSecrets");
    registerOTel({ spanProcessors: [redactSecrets, "auto"] });
  }

  if (process.env["NEXT_RUNTIME"] === "nodejs") {
    // Before any schema is made: the compiled server can only interpret the code zod generates.
    const { config } = await import("zod");
    config({ jitless: true });

    const { startBotSubscription } = await import("@/lib/discord/bot");
    const { watchOnline } = await import("@/lib/discord/online");
    const { refreshIpDenyList } = await import("@/lib/ipDenyList");
    const { startCommentarySchedule } = await import("@/lib/commentary");
    const { localOrigin, warmCovers } = await import("@/lib/covers");
    const { bridgeConsole, log } = await import("@/lib/log");
    const { runMigrationsUntilApplied } = await import("@/lib/migrations");
    const { markReady } = await import("@/lib/readiness");
    const { startScrobbleSync } = await import("@/lib/scrobbles");

    bridgeConsole();
    void refreshIpDenyList();

    // Not awaited, so /health can answer 503 while the database is out.
    runMigrationsUntilApplied()
      .then(() => {
        markReady("migrations");
        startScrobbleSync();
        startCommentarySchedule();
        watchOnline();
        // After migrations, so new bot code never meets an old schema.
        return startBotSubscription();
      })
      .then(() => {
        markReady("bot");
        warmCovers(localOrigin);
      })
      .catch((err) => {
        log.error({ err }, "Failed to start bot subscription");
      });
  }
}
