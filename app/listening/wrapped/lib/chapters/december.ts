import { december, EMO, genreShare, MONTHS } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { drawGenres, percent } from "./genreChart";

const DECEMBER = MONTHS.length - 1;
const DETAIL_AT = 5.5;

const share = percent(genreShare(EMO, DECEMBER));
const before = percent(genreShare(EMO, 0, DECEMBER));
const [loudest] = december;

const OPENING = `One month does not look like the others. Emo and folk punk were ${before} of your plays until December, and then ${share}.`;
const DETAIL = `${loudest?.name}, ${loudest?.plays} times in one month. Is everything all right? Blink twice.`;

export const decemberChapter: Chapter = {
  id: "december",
  caption: `${OPENING} Most played in December: ${december
    .map(({ name, plays }) => `${name}, ${plays}`)
    .join("; ")}. ${DETAIL}`,
  draw(stage) {
    const { grid, time } = stage;
    const content = stage.present(
      [
        { text: OPENING, start: 1 },
        { text: DETAIL, start: DETAIL_AT },
      ],
      { mood: time >= DETAIL_AT ? "dizzy" : "calm" },
    );
    const { left, top } = drawGenres(grid, content, {
      months: MONTHS.length,
      emoOnly: true,
    });
    grid.lettering(left, top, share, COLOR.red, stage.progress(0.3, 0.8));
    const note = { fg: COLOR.red };
    if (grid.vertical) {
      grid.text(left + 26, top + 1, "of December", note);
      grid.text(left + 26, top + 2, EMO, note);
    } else {
      grid.text(left, top + 6, `of December: ${EMO}`, note);
    }
    const list = top + (grid.vertical ? 5 : 9);
    december.forEach(({ name, plays }, index) => {
      const start = 1.5 + index * 0.25;
      stage.noteAt(start, 0.5 - index * 0.1);
      if (time < start) return;
      const line = list + index * (grid.vertical ? 1 : 2);
      grid.text(left, line, name, { fg: COLOR.white });
      const count = String(plays).padStart(4);
      grid.text(content.x + content.width - 6, line, count, {
        fg: COLOR.yellow,
        bg: COLOR.black,
      });
    });
    grid.status("C:\\WRAPPED> TYPE GENRES.SYS /DEC");
  },
};
