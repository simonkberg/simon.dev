import { formatNumber } from "@/lib/formatNumber";

import {
  DAYS,
  NOVEMBER_DAYS,
  NOVEMBER_TOTAL,
  playsThrough,
  TOTAL,
} from "../data";
import type { Chapter } from "../Stage";
import { drawLand, LAND_TEXT_ROWS } from "./year";

const START = 1.5;
const DAYS_PER_SECOND = 4;
const DECEMBER_DAYS = DAYS - NOVEMBER_DAYS;

const extra = TOTAL - NOVEMBER_TOTAL;
const SPEECH = `${formatNumber(extra)} more songs, and not one silent day. That is enough to change the results. Shall we?`;

export const decemberChapter: Chapter = {
  id: "december",
  caption: `December. The count goes from ${formatNumber(NOVEMBER_TOTAL)} to ${formatNumber(TOTAL)}. ${SPEECH}`,
  draw(stage) {
    const { grid } = stage;
    const flown = stage.count(START, DAYS_PER_SECOND, DECEMBER_DAYS);
    const day = Math.min(DAYS - 1, NOVEMBER_DAYS + flown);
    const counted = playsThrough(NOVEMBER_DAYS + Math.floor(flown));
    drawLand(stage, day, formatNumber(counted));
    const counting = flown < DECEMBER_DAYS;
    const today = Math.floor(flown);
    if (counting) {
      stage.beepAt(START + today / DAYS_PER_SECOND, 200 + today * 20, 0.05);
    }
    stage.glitchAt(START, 0.8);
    const done = stage.after(START, DECEMBER_DAYS / DAYS_PER_SECOND);
    const foot = grid.vertical ? LAND_TEXT_ROWS + 2 : 2;
    stage.aside({ text: SPEECH, start: done + 0.3 }, grid.height - foot);
    grid.status("Reading sector DEC ...");
  },
};
