import { albums } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { arrival, describe, drawList } from "./list";

const WINNER_AT = 2.4;

const [winner] = albums;
const OPENING = `${winner?.title} by ${winner?.artist} is your album of the year.`;
const RACE =
  "It was close. Champion Trees led for most of the year, and were only passed on 18 December.";

export const albumsChapter: Chapter = {
  id: "albums",
  caption: `The albums you played the most. ${describe(albums)} ${OPENING} ${RACE}`,
  draw(stage) {
    stage.chimeAt(WINNER_AT);
    const content = stage.present([
      { text: OPENING, start: WINNER_AT },
      { text: RACE, start: 5.5 },
    ]);
    drawList(stage, content, {
      title: "ALBUMS",
      file: "ALBUMS.DB",
      color: COLOR.lime,
      most: winner?.plays ?? 1,
      rows: albums.map(({ title, artist, plays }, index) => ({
        title,
        detail: artist,
        plays,
        highlight: index === 0 && stage.time >= WINNER_AT,
        reveal: arrival(stage, index),
      })),
    });
    stage.grid.status("C:\\WRAPPED> TOP ALBUMS /2026");
  },
};
