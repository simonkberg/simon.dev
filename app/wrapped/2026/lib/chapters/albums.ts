import { december, november, type Title } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { arrival, describe, drawList, type Row, ROWS } from "./list";

const SWAP_AT = 6;
/** Where albums outside the top ten wait. */
const OUTSIDE = ROWS + 2;

const same = (a: Title) => (b: Title) =>
  a.title === b.title && a.artist === b.artist;

// Both top tens together, each album with its place before and after December.
const entries = [
  ...december.albums,
  ...november.albums.filter((album) => !december.albums.some(same(album))),
].map((album) => {
  const from = november.albums.findIndex(same(album));
  const to = december.albums.findIndex(same(album));
  const before = november.albums[from]?.plays;
  const after = december.albums[to]?.plays;
  return {
    title: album.title,
    artist: album.artist,
    from: from === -1 ? OUTSIDE : from,
    to: to === -1 ? OUTSIDE : to,
    before: before ?? after ?? 0,
    after: after ?? before ?? 0,
  };
});

const [oldWinner] = november.albums;
const [newWinner] = december.albums;
const climber = december.albums.reduce((a, b) =>
  b.rankInNovember > a.rankInNovember ? b : a,
);
const climberRank = december.albums.indexOf(climber) + 1;

const OPENING = `On 30 November, ${oldWinner?.artist} have the album of the year. They have made a speech. Everyone is crying.`;
const TWIST = `Then December. ${newWinner?.artist} go from third to first. And ${climber.artist} climb from place ${climber.rankInNovember} to place ${climberRank} in one month. Sorry about the speech.`;

export const albumsChapter: Chapter = {
  id: "albums",
  caption: `${OPENING} ${TWIST} Your albums of 2026: ${describe(december.albums)}`,
  draw(stage) {
    const swapped = stage.time >= SWAP_AT;
    const content = stage.present(
      [
        { text: OPENING, start: 2.2 },
        { text: TWIST, start: SWAP_AT + 1.5 },
      ],
      { mood: swapped ? "hearts" : "calm" },
    );
    stage.glitchAt(SWAP_AT, 1);
    stage.beepAt(SWAP_AT, 80, 0.2, 0.05);
    const moved = stage.progress(SWAP_AT, 1.8);
    const rows = entries.map((entry): Row => {
      const { title, artist, from, to, before, after } = entry;
      const winner = to === 0 && from !== 0;
      const arrived = from === OUTSIDE;
      return {
        position: from + (to - from) * moved,
        title,
        detail: artist,
        plays: before + (after - before) * moved,
        highlight: swapped && (winner || arrived),
        reveal: swapped ? 1 : arrival(stage, Math.min(from, ROWS - 1), 0.3),
      };
    });
    drawList(stage, content, {
      title: "ALBUMS",
      file: swapped ? "31 December" : "30 November",
      color: COLOR.lime,
      most: newWinner?.plays ?? 1,
      // The ones that win are drawn last, over the ones they pass.
      rows: rows.toReversed(),
    });
    stage.grid.status("C:\\WRAPPED> COMPARE ALBUMS.NOV ALBUMS.DEC");
  },
};
