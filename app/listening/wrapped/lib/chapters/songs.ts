import { songs } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { arrival, describe, drawList } from "./list";

const WINNER_AT = 2.4;

const [winner] = songs;
const SPEECH = `${winner?.title} by ${winner?.artist}, ${winner?.plays} times. I know all the words. I am a cat.`;

export const songsChapter: Chapter = {
  id: "songs",
  caption: `The songs you played the most. ${describe(songs)} ${SPEECH}`,
  draw(stage) {
    stage.chimeAt(WINNER_AT);
    const won = stage.time >= WINNER_AT;
    const content = stage.present([{ text: SPEECH, start: WINNER_AT }], {
      mood: won ? "hearts" : "calm",
    });
    drawList(stage, content, {
      title: "SONGS",
      file: "SONGS.DB",
      color: COLOR.pink,
      most: winner?.plays ?? 1,
      rows: songs.map(({ title, artist, plays }, index) => ({
        title,
        detail: artist,
        plays,
        highlight: index === 0 && won,
        reveal: arrival(stage, index),
      })),
    });
    stage.grid.status("C:\\WRAPPED> TOP SONGS /2026");
  },
};
