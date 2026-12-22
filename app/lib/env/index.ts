import { anthropicEnv } from "./anthropic";
import { databaseEnv } from "./database";
import { discordEnv } from "./discord";
import { lastfmEnv } from "./lastfm";
import { sessionEnv } from "./session";

// Only next.config.ts and tests import this: a cached function would key on every secret.
export const env = {
  ...sessionEnv,
  ...discordEnv,
  ...lastfmEnv,
  ...anthropicEnv,
  ...databaseEnv,
};

export type Env = typeof env;
