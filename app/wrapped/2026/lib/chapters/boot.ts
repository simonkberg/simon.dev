import { formatNumber } from "@/lib/formatNumber";

import { NOVEMBER_TOTAL, SOUND_DAYS } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";

const found = formatNumber(NOVEMBER_TOTAL);
const HELLO = `Oh. You are early. I am CAT. I was in the headphones all year, and I kept everything: ${found} songs, about ${SOUND_DAYS.november} days of sound. Press Next and I will show you.`;

const LINES = [
  { at: 0.9, text: "MEOW-DOS 9.0  (C) 2026 CATNIP SYSTEMS" },
  { at: 1.3, text: "" },
  { at: 1.4, text: "Memory test ......... 9 lives OK" },
  { at: 1.9, text: "Headphones .......... warm" },
  { at: 2.3, text: "Keyboard ............ slept on" },
  { at: 2.7, text: "" },
  { at: 2.8, text: "Mounting drive 2026:" },
  { at: 3.2, text: `  ${found} songs found` },
  { at: 3.6, text: "  Sector DEC ........ not read" },
  { at: 4.1, text: "" },
  { at: 4.2, text: "C:\\> WRAPPED.EXE /USER:SIMON" },
];
const CAT_AT = 5;

export const boot: Chapter = {
  id: "boot",
  caption: HELLO,
  draw(stage) {
    const { grid } = stage;
    const content = stage.present([{ text: HELLO, start: CAT_AT + 0.4 }]);
    stage.sceneBrightness = stage.progress(CAT_AT, 0.4);
    stage.glitchAt(CAT_AT, 1);
    stage.beepAt(0.9, 880, 0.12, 0.03);
    stage.beepAt(CAT_AT, 90, 0.2, 0.05);

    let y = content.y + 1;
    const reveal = stage.progress(CAT_AT, 1);
    grid.lettering(content.x, 17, "2026", COLOR.orange, reveal);
    for (const { at, text } of LINES) {
      if (stage.time >= at) {
        const important = text.includes("songs found");
        const fg = important ? COLOR.yellow : COLOR.silver;
        grid.text(content.x, y, text, { fg });
      }
      y += 1;
    }
    if (stage.clock % 1 < 0.5 && stage.time < CAT_AT) {
      const shown = LINES.filter(({ at }) => stage.time >= at).length;
      grid.put(content.x, content.y + 1 + shown, "█", { fg: COLOR.silver });
    }
    grid.status("WRAPPED.EXE");
  },
};
