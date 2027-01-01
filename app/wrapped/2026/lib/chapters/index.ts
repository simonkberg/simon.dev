import type { Chapter } from "../Stage";
import { albumsChapter } from "./albums";
import { artistsChapter } from "./artists";
import { boot } from "./boot";
import { crash } from "./crash";
import { credits } from "./credits";
import { decemberChapter } from "./december";
import { emo } from "./emo";
import { genresChapter } from "./genres";
import { nightChapter } from "./night";
import { silence } from "./silence";
import { songsChapter } from "./songs";
import { summary } from "./summary";
import { year } from "./year";

export const chapters: Chapter[] = [
  boot,
  year,
  silence,
  artistsChapter,
  songsChapter,
  nightChapter,
  genresChapter,
  crash,
  credits,
  decemberChapter,
  albumsChapter,
  emo,
  summary,
];

/** Where the show pretends to end. */
export const FAKE_ENDING = chapters.indexOf(credits);
