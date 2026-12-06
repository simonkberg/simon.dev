/**
 * Fills a URL's `{environment}` with the Railway environment's database name, as
 * preview-database.yml names each PR's fork; undefined if it has none to fill it with.
 */
export function environmentDatabase(
  url: string,
  environment: string | undefined,
): string | undefined {
  if (!url.includes("{environment}")) return url;
  const database = environment?.toLowerCase().replace(/[^a-z0-9-]/g, "");
  return database ? url.replaceAll("{environment}", database) : undefined;
}
