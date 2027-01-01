import { genres, genreShare, MONTHS } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { drawGenres, genreColor, percent } from "./genreChart";

const shares = genres
  .map(({ name }) => ({ name, share: genreShare(name) }))
  .toSorted((a, b) => b.share - a.share);

const [first, second] = shares;
const SPEECH = `Mostly ${first?.name}, then ${second?.name}. Sensible, slightly sad guitars. Very tasteful.`;

export const genresChapter: Chapter = {
  id: "genres",
  caption: `${SPEECH} ${shares
    .map(({ name, share }) => `${name} ${percent(share)}`)
    .join(", ")}.`,
  draw(stage) {
    const { grid } = stage;
    const content = stage.present([{ text: SPEECH, start: 2.5 }]);
    const months = Math.round(stage.progress(0.3, 3) * MONTHS.length);
    const { left, top } = drawGenres(grid, content, { months });
    const gap = grid.vertical ? 1 : 2;
    shares.forEach(({ name, share }, index) => {
      if (stage.time < 1 + index * 0.15) return;
      const line = top + index * gap;
      const style = { fg: COLOR.white };
      grid.text(left, line, "██", { fg: genreColor(name) });
      grid.text(left + 3, line, name, style);
      const value = percent(share).padStart(3);
      grid.text(content.x + content.width - 5, line, value, style);
    });
    grid.status("C:\\WRAPPED> TYPE GENRES.SYS");
  },
};
