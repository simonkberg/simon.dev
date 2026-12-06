import z from "zod";

import { environmentDatabase } from "../environmentDatabase";
import { defineEnv } from "./define";

export const tursoEnv = defineEnv(
  {
    TURSO_DATABASE_URL: z
      .string("TURSO_DATABASE_URL is required")
      .transform((url, ctx) => {
        const database = environmentDatabase(
          url,
          process.env["RAILWAY_ENVIRONMENT_NAME"],
        );
        if (database === undefined) {
          ctx.addIssue({
            code: "custom",
            message:
              "TURSO_DATABASE_URL has {environment} but RAILWAY_ENVIRONMENT_NAME is unset or names no database",
          });
          return z.NEVER;
        }
        return database;
      })
      .pipe(z.url("TURSO_DATABASE_URL must be a valid URL")),
    TURSO_AUTH_TOKEN: z.string().min(1, "TURSO_AUTH_TOKEN is required"),
  },
  {
    TURSO_DATABASE_URL: process.env["TURSO_DATABASE_URL"],
    TURSO_AUTH_TOKEN: process.env["TURSO_AUTH_TOKEN"],
  },
);
