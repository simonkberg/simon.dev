import { readFileSync } from "node:fs";
import { join } from "node:path";

const css = readFileSync(
  join(import.meta.dirname, "../app/global.css"),
  "utf8",
);
const panes = /^:root\[data-variant="panes"\] \{([^}]*)\}/m.exec(css)?.[1];

// OKLab to sRGB, as CSS Color 4 defines it.
export function oklchToHex(oklch: string): string {
  const [l, c, h] = oklch.slice("oklch(".length, -1).split(" ").map(Number) as [
    number,
    number,
    number,
  ];
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const lms = [
    (l + 0.3963377774 * a + 0.2158037573 * b) ** 3,
    (l - 0.1055613458 * a - 0.0638541728 * b) ** 3,
    (l - 0.0894841775 * a - 1.291485548 * b) ** 3,
  ] as const;
  const linear = [
    4.0767416621 * lms[0] - 3.3077115913 * lms[1] + 0.2309699292 * lms[2],
    -1.2684380046 * lms[0] + 2.6097574011 * lms[1] - 0.3413193965 * lms[2],
    -0.0041960863 * lms[0] - 0.7034186147 * lms[1] + 1.707614701 * lms[2],
  ];
  return `#${linear
    .map((x) => {
      const srgb = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
      const byte = Math.round(Math.min(1, Math.max(0, srgb)) * 255);
      return byte.toString(16).padStart(2, "0");
    })
    .join("")}`;
}

/** A panes custom property's value in a theme, in hex, for copies of the palette outside CSS. */
export function panesHex(
  property: string,
  theme: "light" | "dark",
): string | undefined {
  const match = new RegExp(
    `^\\s*${property}: light-dark\\((oklch\\([^)]+\\)), (oklch\\([^)]+\\))\\);`,
    "m",
  ).exec(panes ?? "");
  const value = match?.[theme === "light" ? 1 : 2];
  return value && oklchToHex(value);
}
