import { anthropicEnv } from "./anthropic";
import { discordEnv } from "./discord";
import { lastfmEnv } from "./lastfm";
import { sessionEnv } from "./session";
import { tursoEnv } from "./turso";

/**
 * Every variable, so `next.config.ts` fails a build that lacks one. Only it and tests import
 * this: a cached function importing it would hold every secret in its key.
 */
export const env = {
  ...sessionEnv,
  ...discordEnv,
  ...lastfmEnv,
  ...anthropicEnv,
  ...tursoEnv,
};

export type Env = typeof env;
