import { formatNumber, formatPlays } from "@/lib/formatNumber";

import {
  dayName,
  DAYS,
  days,
  monthOf,
  MONTHS,
  NOVEMBER_DAYS,
  NOVEMBER_TOTAL,
  playsThrough,
} from "../data";
import { COLOR } from "../glyphs";
import type { Chapter, Stage } from "../Stage";
import { wrap } from "../text";

const DAYS_PER_SECOND = 10;
const TAKEOFF = 1.5;

const INTRO =
  "Your year as a landscape. Each ridge is a day, midnight on the left and 11 at night on the right. The peaks are the hours you played the most.";

const NOTES = [
  { from: 0, to: 25, text: INTRO },
  {
    from: 34,
    to: 56,
    text: "February. Small hills. You were pacing yourself.",
  },
  {
    from: 92,
    to: 114,
    text: "April. The ground gets loud, and it stays loud.",
  },
  {
    from: 120,
    to: 142,
    text: "See the ridge across the night of 6 May? Eight songs, fourteen times each. You were asleep.",
  },
  {
    from: 146,
    to: 168,
    text: "And 1 June, the same again. We are coming back to that one.",
  },
  {
    from: 255,
    to: 283,
    text: "28 September: 279 plays, and only one song came on twice.",
  },
  {
    from: 318,
    to: DAYS,
    text: "30 November, where a wrapped is supposed to end.",
  },
];

/** The camera's day. Without motion it cuts from month to month. */
function dayAt({ time, still }: Stage) {
  const day = Math.min(
    NOVEMBER_DAYS - 1,
    Math.max(0, time - TAKEOFF) * DAYS_PER_SECOND,
  );
  return still && day < NOVEMBER_DAYS - 1 ? monthOf(day).start : day;
}

/** How much of the screen's foot the month and its counts take. */
export const LAND_TEXT_ROWS = 10;

/** The land, and where in it we are, under the month or a title of its own. */
export function drawLand(stage: Stage, day: number, title?: string) {
  const { grid } = stage;
  const today = Math.floor(day);
  const month = monthOf(today);
  stage.scene = {
    name: "terrain",
    uniforms: { day, rise: stage.progress(0, 2) },
  };
  const plays = playsThrough(month.end) - playsThrough(month.start);
  const y = grid.height - LAND_TEXT_ROWS;
  const name = month.name.toUpperCase();
  const fits = grid.letteringWidth(name) < grid.width - 2;
  const label = title ?? (fits ? name : name.slice(0, 3));
  grid.lettering(2, y, label, title ? COLOR.yellow : COLOR.white);
  const date = `${dayName(today)}: ${formatPlays(days[today] ?? 0)}`;
  grid.text(2, y + 6, date, { fg: COLOR.yellow });
  const total = `${formatNumber(plays)} in all of ${month.name}`;
  grid.text(2, y + 7, total, { fg: COLOR.cyan });
}

export const year: Chapter = {
  id: "year",
  caption: `${INTRO} From 1 January to 30 November there are ${formatNumber(NOVEMBER_TOTAL)} plays. The quietest month is January and the loudest is October.`,
  draw(stage) {
    const { grid } = stage;
    const day = dayAt(stage);
    drawLand(stage, day);
    const note = NOTES.find(({ from, to }) => day >= from && day < to);
    if (note) {
      const width = Math.min(60, grid.width - 4);
      wrap(note.text, width).forEach((line, index) => {
        grid.center(1 + index, line, { fg: COLOR.white, bg: COLOR.black });
      });
    }
    const today = Math.floor(day);
    if (MONTHS.some(({ start }) => start === today)) {
      stage.beepAt(TAKEOFF + today / DAYS_PER_SECOND, 110, 0.06);
    }
    grid.status("C:\\WRAPPED> YEAR.EXE");
  },
};
