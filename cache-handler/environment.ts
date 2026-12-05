// PR previews each reach their own fork, which preview-database.yml names the same way.
// Shared with app/lib/env/turso.ts, so the app and the cache resolve the same database.
export function environmentDatabase(
  url: string,
  environment: string | undefined,
): string {
  if (!environment) return url;
  const database = environment.toLowerCase().replace(/[^a-z0-9-]/g, "");
  return url.replace("{environment}", database);
}
