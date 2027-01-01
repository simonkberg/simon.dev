import { favourites, MONTHS } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { centered, truncate } from "../text";

const REVEAL = 6;
const NAME_WIDTH = 24;

const names = favourites.map(({ name }) => name);
const most = Math.max(...favourites.map(({ plays }) => plays));
const back = names.find((name, month) => names.indexOf(name) !== month) ?? "";

const TITLE = "MONTHS";
const OPENING = `The artist you played the most, month by month. You changed your mind a lot: ${new Set(names).size} favourites in twelve months.`;
const TWIST = `Only ${back} came back for a second month. That is how you win a year.`;

export const favouritesChapter: Chapter = {
  id: "favourites",
  caption: `${OPENING} ${favourites
    .map(
      ({ name, plays }, month) => `${MONTHS[month]?.name}: ${name}, ${plays}.`,
    )
    .join(" ")} ${TWIST}`,
  draw(stage) {
    const { grid } = stage;
    const { x, y, width } = stage.present([
      { text: OPENING, start: 1.2 },
      { text: TWIST, start: REVEAL },
    ]);
    stage.chimeAt(REVEAL);
    const titleWidth = grid.letteringWidth(TITLE);
    const titleX = grid.vertical ? x + centered(titleWidth, width) : x;
    grid.lettering(titleX, y, TITLE, COLOR.orange);
    const top = y + 5;
    const height = MONTHS.length + 5;
    grid.box({ x, y: top, width, height }, { title: "FAVOURITES.DB" });
    favourites.forEach(({ name, plays }, month) => {
      const start = 0.3 + month * 0.15;
      const reveal = stage.progress(start, 0.7);
      stage.noteAt(start, plays / most);
      if (reveal === 0) return;
      const row = top + 1 + month + Math.floor(month / 3);
      const highlight = name === back && stage.time >= REVEAL;
      const bg = highlight ? COLOR.darkRed : COLOR.blue;
      const fg = highlight ? COLOR.yellow : COLOR.white;
      grid.fill({ x: x + 1, y: row, width: width - 2, height: 1 }, " ", { bg });
      const label = MONTHS[month]?.name.slice(0, 3) ?? "";
      grid.text(x + 2, row, label, { fg: COLOR.cyan, bg });
      grid.text(x + 6, row, truncate(name, NAME_WIDTH), { fg, bg });
      const count = x + 7 + NAME_WIDTH;
      grid.text(count, row, String(plays).padStart(3), { fg, bg });
      const room = x + width - 2 - (count + 4);
      const bar = Math.round((plays / most) * room * reveal);
      grid.text(count + 4, row, "▀".repeat(bar), { fg: COLOR.orange, bg });
    });
    grid.status("C:\\WRAPPED> TOP ARTISTS /MONTHLY");
  },
};
