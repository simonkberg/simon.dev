// A fixed locale, so server and client render the same digits, as the dates do.
const formats = new Map<number, Intl.NumberFormat>();

export function formatNumber(value: number, decimals = 0): string {
  let format = formats.get(decimals) ?? formats.get(0);
  if (format === undefined) {
    format = new Intl.NumberFormat("en-US", {
      minimumFractionDigits: decimals,
      maximumFractionDigits: decimals,
    });
    formats.set(0, format);
  }
  return format.format(value);
}

// `shown` counts up to `count` without the unit flipping on the way.
export const formatPlays = (count: number, shown = count): string =>
  `${formatNumber(shown)} ${count === 1 ? "play" : "plays"}`;
