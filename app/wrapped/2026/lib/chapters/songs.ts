import { night, november } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { arrival, describe, drawList } from "./list";

const { songs } = november;
const [winner] = songs;
const winnerAtNight = night.order.filter(
  (song) => song >= 0 && night.songs[song]?.title === winner?.title,
).length;

const OPENING = `${winner?.title} by ${winner?.artist}, ${winner?.plays} times. I know all the words. I am a cat.`;
const TWIST = `A confession, though. ${winnerAtNight} of those plays were on one single night. Come, I will show you.`;

export const songsChapter: Chapter = {
  id: "songs",
  caption: `The songs you played the most. ${describe(songs)} ${OPENING} ${TWIST}`,
  draw(stage) {
    const content = stage.present(
      [
        { text: OPENING, start: 2.4 },
        { text: TWIST, start: 7 },
      ],
      { mood: stage.time > 2.4 && stage.time < 7 ? "hearts" : "calm" },
    );
    drawList(stage, content, {
      title: "SONGS",
      file: "SONGS.DB",
      color: COLOR.pink,
      most: winner?.plays ?? 1,
      rows: songs.map(({ title, artist, plays }, index) => ({
        position: index,
        title,
        detail: artist,
        plays,
        highlight: index === 0 && stage.time >= 2.4,
        reveal: arrival(stage, index, 0.3),
      })),
    });
    stage.grid.status("C:\\WRAPPED> TOP SONGS /2026");
  },
};
