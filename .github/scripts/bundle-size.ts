import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

type RouteStats = { route: string; firstLoadChunkPaths: string[] };

type Sizes = Record<string, number>;

// CI restores main's copy here before this run overwrites it.
const sizesPath = ".next/bundle-sizes.json";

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
let changed = false;
for (const [route, size] of Object.entries(sizes)) {
  const routeChange = change(route, size);
  if (routeChange !== "–") changed = true;
  lines.push(`| \`${route}\` | ${kB(size)} | ${routeChange} |`);
}
for (const route of Object.keys(baseline ?? {})) {
  if (route in sizes) continue;
  changed = true;
  lines.push(`| \`${route}\` | | removed |`);
}
lines.push("");
const mainSha = process.env["MAIN_KEY"]?.replace("bundle-sizes-", "");
if (baseline === undefined) {
  lines.push("No sizes from main to compare with yet.");
} else if (mainSha) {
  let comparison = `Compared with main at ${mainSha.slice(0, 7)}.`;
  if (!changed) comparison += " No route's first load JS changed.";
  lines.push(comparison);
}
const analyzerUrl = process.env["ANALYZER_URL"];
if (analyzerUrl) {
  lines.push(
    "",
    `[Bundle analyzer](${analyzerUrl}): it loads its data over HTTP, so \`index.html\` opened from disk stays empty. Unzip it and serve the folder, e.g. \`npx serve <folder>\`.`,
  );
}

writeFileSync(".next/bundle-size.md", `${lines.join("\n")}\n`);
