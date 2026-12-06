import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

type RouteStats = { route: string; firstLoadChunkPaths: string[] };

type Sizes = Record<string, number>;

// CI restores main's copies of these, and this run overwrites the sizes.
const sizesPath = ".next/bundle-sizes.json";
const historyPath = ".next/diagnostics/analyze/history/history.json";

const routes: RouteStats[] = JSON.parse(
  readFileSync(".next/diagnostics/route-bundle-stats.json", "utf8"),
);

const gzipped = new Map<string, number>();
function gzipSize(path: string) {
  const size = gzipped.get(path) ?? gzipSync(readFileSync(path)).length;
  gzipped.set(path, size);
  return size;
}

const sizes: Sizes = {};
for (const { route, firstLoadChunkPaths } of routes.toSorted((a, b) =>
  a.route.localeCompare(b.route),
)) {
  sizes[route] = firstLoadChunkPaths.reduce(
    (sum, path) => sum + gzipSize(path),
    0,
  );
}
const baseline: Sizes | undefined = existsSync(sizesPath)
  ? JSON.parse(readFileSync(sizesPath, "utf8"))
  : undefined;
writeFileSync(sizesPath, JSON.stringify(sizes, null, 2));

const kB = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;

function change(route: string, size: number) {
  if (baseline === undefined) return "";
  const before = baseline[route];
  if (before === undefined) return "new";
  const diff = size - before;
  if (diff === 0) return "–";
  const sign = diff > 0 ? "+" : "−";
  const abs = Math.abs(diff);
  return `${sign}${kB(abs)} (${sign}${((abs / before) * 100).toFixed(1)}%)`;
}

const lines = [
  "### Bundle size",
  "",
  "| Route | First load JS (gzip) | Change vs main |",
  "| :-- | --: | --: |",
];
const analyzerHost = process.env["ANALYZER_HOST"];
const mainSnapshot: string | undefined = existsSync(historyPath)
  ? JSON.parse(readFileSync(historyPath, "utf8")).snapshots[0]?.name
  : undefined;

function analyzerLink(route: string) {
  const params = new URLSearchParams({ route });
  if (mainSnapshot === undefined) return `${analyzerHost}/analyze?${params}`;
  params.set("from", `snapshot:${mainSnapshot}`);
  params.set("to", "latest");
  return `${analyzerHost}/compare?${params}`;
}

let changed = false;
for (const [route, size] of Object.entries(sizes)) {
  const routeChange = change(route, size);
  if (routeChange !== "–") changed = true;
  let name = `\`${route}\``;
  if (analyzerHost) name = `[${name}](${analyzerLink(route)})`;
  lines.push(`| ${name} | ${kB(size)} | ${routeChange} |`);
}
for (const route of Object.keys(baseline ?? {})) {
  if (route in sizes) continue;
  changed = true;
  lines.push(`| \`${route}\` | | removed |`);
}
lines.push("");
const mainSha = process.env["MAIN_KEY"]?.replace("bundle-main-", "");
if (baseline === undefined) {
  lines.push("No sizes from main to compare with yet.");
} else if (mainSha) {
  let comparison = `Compared with main at ${mainSha.slice(0, 7)}.`;
  if (!changed) comparison += " No route's first load JS changed.";
  lines.push(comparison);
}
const artifactUrl = process.env["ANALYZER_ARTIFACT_URL"];
if (analyzerHost) {
  const against = mainSnapshot === undefined ? "" : " against main";
  lines.push(
    "",
    `Each route opens in the [bundle analyzer](${analyzerHost})${against}.`,
  );
} else if (artifactUrl) {
  lines.push(
    "",
    `[Bundle analyzer](${artifactUrl}): it loads its data over HTTP, so \`index.html\` opened from disk stays empty. Unzip it and serve the folder, e.g. \`npx serve <folder>\`.`,
  );
}

writeFileSync(".next/bundle-size.md", `${lines.join("\n")}\n`);
