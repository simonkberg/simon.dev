import { songs } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { describe, drawList, titleRows } from "./list";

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
      color: COLOR.pink,
      rows: titleRows(songs, won),
    });
  },
};
