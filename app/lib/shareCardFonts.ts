import "server-only";
import { readFile } from "node:fs/promises";

import { cacheLife } from "next/cache";

// Satori reads no woff2, hence the release TTFs.
// An ArrayBuffer, since a cached Buffer comes back as one Satori can't read.
const read = async (url: URL) => new Uint8Array(await readFile(url)).buffer;

// Cached, since awaiting a read would make every card render per request.
// Apart from shareCard.tsx, since importing next/og costs a cached function its durable key.
// Literal URLs: Turbopack resolves a template's every expansion to one file.
export async function loadFonts() {
  "use cache";
  cacheLife("max");
  const [regular, bold, italic] = await Promise.all([
    read(new URL("../assets/og/IosevkaSS08-Regular.ttf", import.meta.url)),
    read(new URL("../assets/og/IosevkaSS08-Bold.ttf", import.meta.url)),
    read(new URL("../assets/og/IosevkaSS08-Italic.ttf", import.meta.url)),
  ]);
  return [
    { name: "Iosevka", data: regular, weight: 400, style: "normal" } as const,
    { name: "Iosevka", data: bold, weight: 700, style: "normal" } as const,
    { name: "Iosevka", data: italic, weight: 400, style: "italic" } as const,
  ];
}
