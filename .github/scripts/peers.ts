// Bun installs a peer that is out of range without a word, so this fails CI when bun.lock holds one.
import { semver } from "bun";

import lockfile from "../../bun.lock";

// Ranges checked upstream and found stale: "library@version>peer".
const STALE = new Set<string>([]);

const versions = new Map(
  Object.entries(lockfile.packages).map(([path, [id]]) => [
    path,
    id.slice(id.lastIndexOf("@") + 1),
  ]),
);

/** The version the package at `path` loads: its own copy, or the nearest one above it. */
function resolve(path: string, peer: string): string | undefined {
  const parents = path.match(/(?:@[^/]+\/)?[^/]+/g) ?? [];
  for (let depth = parents.length; depth >= 0; depth--) {
    const version = versions.get([...parents.slice(0, depth), peer].join("/"));
    if (version !== undefined) return version;
  }
  return undefined;
}

let failed = false;
for (const [path, [id, , info]] of Object.entries(lockfile.packages)) {
  if (typeof info !== "object") continue;
  for (const [peer, range] of Object.entries(info.peerDependencies ?? {})) {
    const version = resolve(path, peer);
    if (version === undefined || semver.satisfies(version, range)) continue;
    if (STALE.has(`${id}>${peer}`)) continue;
    console.error(`::error::${id} wants ${peer}@${range}, but gets ${version}`);
    failed = true;
  }
}
if (failed) process.exit(1);
