import { anthropicEnv } from "./anthropic";
import { discordEnv } from "./discord";
import { lastfmEnv } from "./lastfm";
import { sessionEnv } from "./session";
import { tursoEnv } from "./turso";

// Only next.config.ts and tests import this: a cached function would key on every secret.
export const env = {
  ...sessionEnv,
  ...discordEnv,
  ...lastfmEnv,
  ...anthropicEnv,
  ...tursoEnv,
};

export type Env = typeof env;
