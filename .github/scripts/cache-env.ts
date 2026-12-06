import { readFileSync } from "node:fs";

// A durable "use cache" key hashes the name and value of every env var its module reads, so a
// new read starts a remote cache over. Next's own reads are listed too: an upgrade that changes
// them starts every key over anyway, as Next's version is in the key.
type Durability = {
  runtimeEnvVarsRead: string[];
  runtimeEnvVarsExistence: string[];
};
type Entry = {
  filename: string;
  exportedName: string;
  workers: Record<string, { durability?: string }>;
  durability?: Record<string, Durability>;
};
type Allowlist = Record<string, string[]>;

const allowlistPath = ".github/scripts/cache-env.json";

const manifest: { node: Record<string, Entry> } = JSON.parse(
  readFileSync(".next/server/server-reference-manifest.json", "utf8"),
);
const allowlist: Allowlist = JSON.parse(readFileSync(allowlistPath, "utf8"));

// The manifest doesn't say which cache handler a function uses.
const isRemote = (filename: string) =>
  readFileSync(filename, "utf8").includes('"use cache: remote"');

const expected: Allowlist = {};
const notDurable = new Set<string>();
for (const { filename, exportedName, workers, durability } of Object.values(
  manifest.node,
)) {
  // Server actions share the manifest; only cached functions have keys.
  if (!exportedName.startsWith("$$RSC_SERVER_CACHE_") || !isRemote(filename)) {
    continue;
  }
  // Next falls back to a per-build key for any page whose worker has no durability.
  if (
    Object.values(workers).some((worker) => worker.durability === undefined)
  ) {
    notDurable.add(filename);
    continue;
  }
  const names = new Set(expected[filename]);
  for (const d of Object.values(durability ?? {})) {
    for (const name of d.runtimeEnvVarsRead.concat(d.runtimeEnvVarsExistence)) {
      names.add(name);
    }
  }
  expected[filename] = [...names].toSorted((a, b) => a.localeCompare(b));
}

if (Object.keys(expected).length === 0 && notDurable.size === 0) {
  console.error(
    "::error::Found no remote-cached functions in the server reference manifest: has Next changed its format?",
  );
  process.exit(1);
}

const errors: string[] = [];
for (const filename of notDurable) {
  errors.push(
    `${filename}: a remote-cached function has no durable key, so its cache starts over on every deploy. Usually its imports read process.env dynamically (process.env[name], Object.entries(process.env)) rather than each variable by name.`,
  );
}

for (const filename of new Set([
  ...Object.keys(expected),
  ...Object.keys(allowlist),
])) {
  if (notDurable.has(filename)) continue;
  const now = new Set(expected[filename]);
  const before = new Set(allowlist[filename]);
  const changes = [
    ...[...now.difference(before)].map((name) => `+${name}`),
    ...[...before.difference(now)].map((name) => `-${name}`),
  ];
  if (changes.length > 0) {
    errors.push(
      `${filename} reads other env vars (${changes.join(", ")}), so its remote cache starts over on the next deploy.`,
    );
  }
}

if (errors.length > 0) {
  const lines = errors.map((error) => `::error::${error}`);
  if (notDurable.size === 0) {
    lines.push(
      "",
      `If that is intended, commit this as ${allowlistPath}:`,
      JSON.stringify(
        Object.fromEntries(
          Object.entries(expected).toSorted(([a], [b]) => a.localeCompare(b)),
        ),
        null,
        2,
      ),
    );
  }
  console.error(lines.join("\n"));
  process.exit(1);
}
console.log(
  `Remote-cached modules read only their allowed env vars (${allowlistPath}).`,
);
