import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

import { mockEnv } from "./mocks/env";

const isCI = process.env["CI"] === "true";

const config = defineConfig({
  plugins: [react({ compiler: true })],
  resolve: { tsconfigPaths: true },
  test: {
    environment: "happy-dom",
    environmentOptions: {
      happyDOM: {
        settings: {
          handleDisabledFileLoadingAsSuccess: true,
          // MSW 3 intercepts below happy-dom's fetch, which would otherwise block mocked cross-origin requests
          fetch: { disableSameOriginPolicy: true },
        },
      },
    },
    include: ["{app,cache-handler}/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
    mockReset: true,
    restoreMocks: true,
    unstubEnvs: true,
    unstubGlobals: true,
    coverage: {
      enabled: isCI,
      provider: "v8",
      reporter: ["text", "text-summary", "lcov"],
      include: ["{app,cache-handler}/**/*.{ts,tsx}"],
    },
    reporters: isCI
      ? ["default", ["junit", { outputFile: "junit.xml" }]]
      : ["default"],
    env: mockEnv,
  },
});

export default config;
