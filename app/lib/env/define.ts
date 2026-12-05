import z from "zod";

/**
 * Parses one consumer's variables. Each consumer has its own module, so a cached function's
 * key holds only the variables its imports read: rotating another secret keeps the cache.
 * Pass `values` read by name: Turbopack can't key on `process.env[name]`, so keys go per deploy.
 */
export function defineEnv<T extends Record<string, z.ZodTypeAny>>(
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
