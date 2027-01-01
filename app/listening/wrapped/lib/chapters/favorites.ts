import { favorites, MONTHS } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { truncate } from "../text";
import { rowStyle } from "./list";

const REVEAL = 6;
const NAME_WIDTH = 24;

const names = favorites.map(({ name }) => name);
const most = Math.max(...favorites.map(({ plays }) => plays));
const back = names.find((name, month) => names.indexOf(name) !== month) ?? "";

const TITLE = "MONTHS";
const OPENING = `The artist you played the most, month by month. You changed your mind a lot: ${new Set(names).size} favorites in twelve months.`;
const TWIST = `Only ${back} came back for a second month. That is how you win a year.`;

export const favoritesChapter: Chapter = {
  id: "favorites",
  caption: `${OPENING} ${favorites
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
    const titleX = grid.align(titleWidth, { x, width });
    grid.lettering(titleX, y, TITLE, COLOR.orange);
    const top = y + 5;
    // A line to each month on a vertical page, grouped by quarter, and two on a horizontal one.
    const lineOf = (month: number) =>
      grid.vertical ? month + Math.floor(month / 3) : month * 2;
    const height = lineOf(MONTHS.length - 1) + 3;
    grid.box({ x, y: top, width, height }, { title: "FAVORITES.DB" });
    favorites.forEach(({ name, plays }, month) => {
      const start = 0.3 + month * 0.15;
      const reveal = stage.progress(start, 0.7);
      stage.noteAt(start, plays / most);
      if (reveal === 0) return;
      const row = top + 1 + lineOf(month);
      const highlight = name === back && stage.time >= REVEAL;
      const { fg, bg } = rowStyle(highlight);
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
