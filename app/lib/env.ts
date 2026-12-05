import z from "zod";

export const env = parseAndValidateEnv(
  {
    SESSION_SECRET: z.preprocess(
      (value) =>
        process.env.NODE_ENV === "development" && value == null
          ? "unsafe_dev_secret"
          : value,
      z.string().min(1, "SESSION_SECRET is required"),
    ),
    // Still accepted on read while sessions move to a rotated SESSION_SECRET.
    SESSION_SECRET_PREVIOUS: z.string().optional(),
    DISCORD_BOT_TOKEN: z.string().min(1, "DISCORD_BOT_TOKEN is required"),
    DISCORD_GUILD_ID: z.string().min(1, "DISCORD_GUILD_ID is required"),
    DISCORD_CHANNEL_ID: z.string().min(1, "DISCORD_CHANNEL_ID is required"),
    LAST_FM_API_KEY: z.string().min(1, "LAST_FM_API_KEY is required"),
    ANTHROPIC_API_KEY: z.string().min(1, "ANTHROPIC_API_KEY is required"),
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
  // Read one by one: Turbopack keys a cached function on the variables it reads, and
  // gives one that reads all of process.env a key that a deploy throws away.
  {
    SESSION_SECRET: process.env["SESSION_SECRET"],
    SESSION_SECRET_PREVIOUS: process.env["SESSION_SECRET_PREVIOUS"],
    DISCORD_BOT_TOKEN: process.env["DISCORD_BOT_TOKEN"],
    DISCORD_GUILD_ID: process.env["DISCORD_GUILD_ID"],
    DISCORD_CHANNEL_ID: process.env["DISCORD_CHANNEL_ID"],
    LAST_FM_API_KEY: process.env["LAST_FM_API_KEY"],
    ANTHROPIC_API_KEY: process.env["ANTHROPIC_API_KEY"],
    TURSO_DATABASE_URL: process.env["TURSO_DATABASE_URL"],
    TURSO_AUTH_TOKEN: process.env["TURSO_AUTH_TOKEN"],
  },
);

export type Env = typeof env;

// PR previews each reach their own fork, which preview-database.yml names the same way.
function withEnvironmentDatabase(value: unknown): unknown {
  const environment = process.env["RAILWAY_ENVIRONMENT_NAME"];
  if (typeof value !== "string" || !environment) return value;
  const database = environment.toLowerCase().replace(/[^a-z0-9-]/g, "");
  return value.replace("{environment}", database);
}

function parseAndValidateEnv<T extends Record<string, z.ZodTypeAny>>(
  schema: T,
  values: Record<keyof T, string | undefined>,
) {
  const envSchema = z.object(schema);

  // An empty variable is an unset one, as in the shell, SKIP_ENV_VALIDATION too.
  const definedEnv = Object.fromEntries(
    Object.entries(values).filter(([, value]) => value !== ""),
  );

  const skipEnvValidation = z
    .stringbool()
    .default(false)
    .parse(process.env["SKIP_ENV_VALIDATION"] || undefined);

  const result = (
    skipEnvValidation ? envSchema.partial() : envSchema
  ).safeParse(definedEnv) as z.ZodSafeParseResult<z.infer<typeof envSchema>>;

  if (!result.success) {
    console.error(
      `✖ Invalid environment variables:\n${z.prettifyError(result.error)}`,
    );

    throw new Error(
      "Invalid environment variables. Check the console output above for details.",
    );
  }

  return result.data;
}
