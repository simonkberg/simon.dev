import { formatNumber, formatPlays } from "@/lib/formatNumber";

import { artists } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { arrival, drawList } from "./list";

const STRANGER = 60;
const REVEAL = 6;

const [winner] = artists;
const strangers = artists.filter(({ before }) => before < STRANGER);

const OPENING = `The artists you played the most. ${winner?.name} wins, with ${formatPlays(winner?.plays ?? 0)}.`;
const TWIST = `The red ones were almost new to you: ${strangers.length} of your top ten had fewer than ${STRANGER} plays in all the years before.`;

export const artistsChapter: Chapter = {
  id: "artists",
  caption: `${OPENING} ${artists
    .map(
      ({ name, plays, before }, index) =>
        `${index + 1}. ${name}, ${formatPlays(plays)}, ${before} before 2026.`,
    )
    .join(" ")} ${TWIST}`,
  draw(stage) {
    const content = stage.present([
      { text: OPENING, start: 2.4 },
      { text: TWIST, start: REVEAL },
    ]);
    stage.chimeAt(REVEAL);
    const revealed = stage.time >= REVEAL;
    drawList(stage, content, {
      title: "ARTISTS",
      file: "ARTISTS.DB",
      color: COLOR.cyan,
      most: winner?.plays ?? 1,
      rows: artists.map(({ name, plays, before }, index) => ({
        title: name,
        detail: `${formatNumber(before)} before`,
        plays,
        highlight: revealed && before < STRANGER,
        reveal: arrival(stage, index),
      })),
    });
    stage.grid.status("C:\\WRAPPED> TOP ARTISTS /2026");
  },
};
