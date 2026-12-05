import { defineConfig } from "vitest/config";

import { mockEnv } from "./mocks/env";

// What a take needs comes from the shell, so env validation names what's missing.
const needed = ["ANTHROPIC_API_KEY", "TURSO_DATABASE_URL", "TURSO_AUTH_TOKEN"];

// Live runs against a real database and the Anthropic API, kept apart from `pnpm test`.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["evals/**/*.eval.ts"],
    setupFiles: ["./evals/setup.ts"],
    testTimeout: 30 * 60_000,
    env: Object.fromEntries(
      Object.entries(mockEnv).filter(
        ([name]) => !needed.includes(name) && !process.env[name],
      ),
    ),
  },
});
