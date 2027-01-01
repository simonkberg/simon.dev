import { formatNumber } from "@/lib/formatNumber";

import { december, SOUND_DAYS, TOTAL } from "../data";
import { COLOR, type Color } from "../glyphs";
import type { Chapter } from "../Stage";
import { truncate } from "../text";

const SPEECH =
  "That was all of it, all twelve months. Same again next year? I will keep the headphones warm.";

const { artists, songs, albums } = december;
const LISTS: { title: string; color: Color; entries: string[] }[] = [
  {
    title: "ARTISTS",
    color: COLOR.cyan,
    entries: artists.slice(0, 5).map(({ name }) => name),
  },
  {
    title: "SONGS",
    color: COLOR.pink,
    entries: songs.slice(0, 5).map(({ title }) => title),
  },
  {
    title: "ALBUMS",
    color: COLOR.lime,
    entries: albums.slice(0, 5).map(({ title }) => title),
  },
];
const count = formatNumber(TOTAL);
const length = `songs, about ${SOUND_DAYS.december} days of sound`;

export const summary: Chapter = {
  id: "summary",
  caption: `2026: ${count} ${length}. ${LISTS.map(({ title, entries }) => `Top ${title.toLowerCase()}: ${entries.join(", ")}.`).join(" ")} ${SPEECH}`,
  draw(stage) {
    const { grid } = stage;
    const { x, y, width } = stage.present([{ text: SPEECH, start: 3.5 }], {
      mood: "hearts",
    });
    const top = y + (grid.vertical ? 0 : 1);
    grid.lettering(x, top, "2026", COLOR.orange, stage.progress(0.3, 0.8));
    const right = x + grid.letteringWidth("2026") + 2;
    if (grid.vertical) {
      grid.text(right, top + 1, `${count} songs`, { fg: COLOR.yellow });
      grid.text(right, top + 2, "about", { fg: COLOR.white });
      grid.text(right, top + 3, `${SOUND_DAYS.december} days`, {
        fg: COLOR.white,
      });
    } else {
      grid.text(right, top + 1, count, { fg: COLOR.yellow });
      grid.text(right, top + 3, length.slice(0, width), { fg: COLOR.white });
    }
    const gap = grid.vertical ? 6 : 7;
    LISTS.forEach(({ title, color, entries }, list) => {
      const line = top + 6 + list * gap;
      if (stage.progress(1 + list * 0.5, 0.3) === 0) return;
      grid.text(x, line, ` ${title} `, { fg: COLOR.black, bg: color });
      entries.forEach((entry, index) => {
        const row = line + index + (grid.vertical ? 0 : 1);
        const text = `${index + 1}  ${truncate(entry, width - 14)}`;
        grid.text(x + 11, row, text, {
          fg: index === 0 ? COLOR.white : COLOR.silver,
        });
      });
    });
    grid.status("1 January to 31 December 2026");
  },
};
