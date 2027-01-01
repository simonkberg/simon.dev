import { formatNumber, formatPlays } from "@/lib/formatNumber";

import { november } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { arrival, drawList } from "./list";

/** Fewer plays than this before 2026 makes an artist a stranger. */
const STRANGER = 60;
const REVEAL = 6;

const { artists } = november;
const [winner] = artists;
const strangers = artists.filter(({ before }) => before < STRANGER);
const WORDS = ["None", "One", "Two", "Three", "Four", "Five", "Six"];

const OPENING = `The artists you played the most. ${winner?.name} wins, and not by a little.`;
const TWIST = `Now look at the red ones. ${WORDS[strangers.length] ?? strangers.length} of your top ten were strangers, with fewer than ${STRANGER} plays in all the years before. You have been on here since 2007.`;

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
      { text: OPENING, start: 1.2 },
      { text: TWIST, start: REVEAL },
    ]);
    const revealed = stage.time >= REVEAL;
    stage.glitchAt(REVEAL, 0.5);
    stage.beepAt(REVEAL, 90, 0.15, 0.04);
    drawList(stage, content, {
      title: "ARTISTS",
      file: "ARTISTS.DB",
      color: COLOR.cyan,
      most: winner?.plays ?? 1,
      rows: artists.map(({ name, plays, before }, index) => ({
        position: index,
        title: name,
        detail: `${formatNumber(before)} before`,
        plays,
        highlight: revealed && before < STRANGER,
        reveal: arrival(stage, index, 0.3),
      })),
    });
    stage.grid.status("C:\\WRAPPED> TOP ARTISTS /2026");
  },
};
