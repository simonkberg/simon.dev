import z from "zod";

import { environmentDatabase } from "../environmentDatabase";
import { defineEnv } from "./define";

// Checked for next.config.ts only: postgres.ts reads the URL itself, outside the bundle.
export const databaseEnv = defineEnv(
  {
    DATABASE_URL: z
      .string("DATABASE_URL is required")
      .transform((url, ctx) => {
        const database = environmentDatabase(
          url,
          process.env["RAILWAY_ENVIRONMENT_NAME"],
        );
        if (database === undefined) {
          ctx.addIssue({
            code: "custom",
            message:
              "DATABASE_URL has {environment} but RAILWAY_ENVIRONMENT_NAME is unset or names no database",
          });
          return z.NEVER;
        }
        return database;
      })
      .pipe(
        z.url({
          protocol: /^postgres(ql)?$/,
          error: "DATABASE_URL must be a Postgres URL",
        }),
      ),
  },
  { DATABASE_URL: process.env["DATABASE_URL"] },
);
