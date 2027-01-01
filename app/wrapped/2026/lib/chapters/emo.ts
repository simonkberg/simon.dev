import { december, EMO, genreShare } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { drawGenres, percent } from "./genreChart";

const NOVEMBER = 10;
const DECEMBER = 11;
const SPOTLIGHT_AT = 2.5;

const shareOf = (month: number) => percent(genreShare(EMO, month, month + 1));
const share = shareOf(DECEMBER);
const { monthArtists } = december;
const [loudest] = monthArtists;

const SPEECH = `Emo and folk punk were ${shareOf(NOVEMBER)} of your November and ${share} of your December. ${loudest?.name}, ${loudest?.plays} times in one month. Is everything all right? Blink twice.`;

export const emo: Chapter = {
  id: "emo",
  caption: `${SPEECH} Most played in December: ${monthArtists
    .map(({ name, plays }) => `${name}, ${plays}`)
    .join("; ")}.`,
  draw(stage) {
    const { grid, time } = stage;
    const lit = time >= SPOTLIGHT_AT;
    const content = stage.present([
      { text: SPEECH, start: SPOTLIGHT_AT + 1.5 },
    ]);
    stage.glitchAt(SPOTLIGHT_AT, 1);
    stage.beepAt(SPOTLIGHT_AT, 70, 0.3, 0.06);

    const { left, top } = drawGenres(grid, content, {
      months: lit ? 12 : 11,
      emoOnly: lit,
    });
    grid.status("C:\\WRAPPED> TYPE GENRES.SYS /DEC");
    if (!lit) {
      grid.text(left, top, "Reading December ...", { fg: COLOR.grey });
      return;
    }
    const reveal = stage.progress(SPOTLIGHT_AT, 0.8);
    grid.lettering(left, top, share, COLOR.red, reveal);
    const note = { fg: COLOR.red };
    if (grid.vertical) {
      grid.text(left + 26, top + 1, "of December", note);
      grid.text(left + 26, top + 2, EMO, note);
    } else {
      grid.text(left, top + 6, `of December: ${EMO}`, note);
    }
    const list = top + (grid.vertical ? 5 : 9);
    monthArtists.forEach(({ name, plays }, index) => {
      if (time < SPOTLIGHT_AT + 1 + index * 0.25) return;
      const line = list + index * (grid.vertical ? 1 : 2);
      grid.text(left, line, name, { fg: COLOR.white });
      const count = String(plays).padStart(4);
      grid.text(content.x + content.width - 6, line, count, {
        fg: COLOR.yellow,
        bg: COLOR.black,
      });
    });
  },
};
