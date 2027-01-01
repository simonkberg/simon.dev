import type { Chapter } from "../Stage";
import { albumsChapter } from "./albums";
import { artistsChapter } from "./artists";
import { boot } from "./boot";
import { crash } from "./crash";
import { decemberChapter } from "./december";
import { favouritesChapter } from "./favourites";
import { genresChapter } from "./genres";
import { noise } from "./noise";
import { silence } from "./silence";
import { songsChapter } from "./songs";
import { summary } from "./summary";
import { year } from "./year";

export const chapters: Chapter[] = [
  boot,
  year,
  silence,
  artistsChapter,
  favouritesChapter,
  songsChapter,
  albumsChapter,
  genresChapter,
  decemberChapter,
  noise,
  crash,
  summary,
];
