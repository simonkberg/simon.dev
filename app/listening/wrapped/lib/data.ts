// A one-off export of the scrobbles table and Last.fm's artist tags, taken on 1 January 2027.
import data from "../data.json";

export interface Title {
  title: string;
  artist: string;
  plays: number;
}

export const MONTHS = [
  { name: "January", start: 0, end: 31 },
  { name: "February", start: 31, end: 59 },
  { name: "March", start: 59, end: 90 },
  { name: "April", start: 90, end: 120 },
  { name: "May", start: 120, end: 151 },
  { name: "June", start: 151, end: 181 },
  { name: "July", start: 181, end: 212 },
  { name: "August", start: 212, end: 243 },
  { name: "September", start: 243, end: 273 },
  { name: "October", start: 273, end: 304 },
  { name: "November", start: 304, end: 334 },
  { name: "December", start: 334, end: 365 },
] as const;

export const sum = (values: Iterable<number>) => {
  let total = 0;
  for (const value of values) total += value;
  return total;
};

export const monthOf = (day: number) =>
  MONTHS.findLast(({ start }) => start <= day) ?? MONTHS[0];

export const dayName = (day: number) => {
  const month = monthOf(day);
  return `${day - month.start + 1} ${month.name}`;
};

export const { days, artists, songs, albums, favourites, december, genres } =
  data;

export const TOTAL = sum(days);

export const monthPlays = MONTHS.map(({ start, end }) =>
  sum(days.slice(start, end)),
);

export const EMO = "emo & folk punk";

export const genreShare = (name: string, from = 0, to?: number) => {
  const plays = (months: number[]) => sum(months.slice(from, to));
  const total = sum(genres.map(({ months }) => plays(months)));
  const genre = genres.find((candidate) => candidate.name === name);
  return genre ? plays(genre.months) / total : 0;
};

/** Roughly how many days the music would take end to end, going by the gaps between plays. */
export const SOUND_DAYS = 110;
