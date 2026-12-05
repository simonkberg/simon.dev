import z from "zod";

import { environmentDatabase } from "../../../cache-handler/environment.ts";
import { defineEnv } from "./define";

export const tursoEnv = defineEnv(
  {
    TURSO_DATABASE_URL: z.preprocess(
      withEnvironmentDatabase,
      z
        .url("TURSO_DATABASE_URL must be a valid URL")
        .refine(
          (url) => !url.includes("{environment}"),
          "TURSO_DATABASE_URL has {environment} but RAILWAY_ENVIRONMENT_NAME is unset",
        ),
    ),
    TURSO_AUTH_TOKEN: z.string().min(1, "TURSO_AUTH_TOKEN is required"),
  },
  {
    TURSO_DATABASE_URL: process.env["TURSO_DATABASE_URL"],
    TURSO_AUTH_TOKEN: process.env["TURSO_AUTH_TOKEN"],
  },
);

function withEnvironmentDatabase(value: unknown): unknown {
  if (typeof value !== "string") return value;
  return environmentDatabase(value, process.env["RAILWAY_ENVIRONMENT_NAME"]);
}
