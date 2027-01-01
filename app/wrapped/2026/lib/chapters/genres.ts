import { genres, genreShare } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { drawGenres, genreColor, percent } from "./genreChart";

const MONTHS_READ = 11;
const shares = genres
  .map(({ name }) => ({ name, share: genreShare(name, 0, MONTHS_READ) }))
  .toSorted((a, b) => b.share - a.share);

const [first, second] = shares;
const OPENING = `Mostly ${first?.name}, then ${second?.name}. Eleven months of sensible, slightly sad guitars. Very tasteful.`;
const MIX_UP =
  "One correction. My files said Friendship play grindcore. That is another Friendship. Yours is gentle alt-country, so I moved all 327 plays by paw.";
const MIX_UP_AT = 8;
const FIXED_AT = 12;

export const genresChapter: Chapter = {
  id: "genres",
  caption: `${OPENING} ${shares
    .map(({ name, share }) => `${name} ${percent(share)}`)
    .join(", ")}. ${MIX_UP}`,
  draw(stage) {
    const { grid, time } = stage;
    const mixedUp = time >= MIX_UP_AT && time < FIXED_AT;
    const content = stage.present(
      [
        { text: OPENING, start: 1.5 },
        { text: MIX_UP, start: MIX_UP_AT },
      ],
      { mood: mixedUp ? "dizzy" : "calm" },
    );
    stage.glitchAt(MIX_UP_AT, 0.7);
    stage.glitchAt(FIXED_AT, 0.3);
    stage.beepAt(MIX_UP_AT, 70, 0.25, 0.05);

    const months = Math.round(stage.progress(0.3, 3) * MONTHS_READ);
    const { left, top } = drawGenres(grid, content, { months });
    const gap = grid.vertical ? 1 : 2;
    shares.forEach(({ name, share }, index) => {
      const shown = stage.progress(1 + index * 0.15, 0.4);
      if (shown === 0) return;
      const wrong = mixedUp && name === "alt-country";
      const label = wrong ? "GRINDCORE ?!" : name;
      const fg = wrong ? COLOR.red : COLOR.white;
      const line = top + index * gap;
      const style = { fg };
      grid.text(left, line, "██", { fg: genreColor(name) });
      grid.text(left + 3, line, label, style);
      const value = percent(share).padStart(3);
      grid.text(content.x + content.width - 5, line, value, style);
    });
    grid.status("C:\\WRAPPED> TYPE GENRES.SYS");
  },
};
