import { join } from "node:path";

import type { NextConfig } from "next";

import "@/lib/env";
import { config } from "@/config";

const serverOnlyPackages = ["emojibase-data", "jose", "zod"];

const nextConfig: NextConfig = {
  output: "standalone",
  cacheComponents: true,
  cacheHandlers: {
    remote: join(import.meta.dirname, "cache-handler/index.ts"),
  },
  logging: { fetches: { fullUrl: true } },
  reactCompiler: true,
  turbopack: {
    root: import.meta.dirname,
    resolveAlias: Object.fromEntries(
      serverOnlyPackages.flatMap((name) => [
        [name, { browser: "server-only" }],
        [`${name}/*`, { browser: "server-only" }],
      ]),
    ),
  },
  typedRoutes: true,
  experimental: {
    turbopackRustReactCompiler: true,
    imgOptSafeMode: true,
    requestInsights: true,
  },
  // Last.fm's CDN 404s some resized covers in some regions, so Next resizes the original.
  images: { remotePatterns: [new URL(`${config.lastfmCoverCdn}**`)] },
};

export default nextConfig;
