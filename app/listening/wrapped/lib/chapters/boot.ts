import { formatNumber } from "@/lib/formatNumber";

import { TOTAL } from "../data";
import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";

const found = formatNumber(TOTAL);
const HELLO =
  "Oh, hello. I am CAT. I was in the headphones all of 2026, and I kept everything. Press Next and I will show you.";

const LINES: { at: number; text: string; important?: boolean }[] = [
  { at: 0.9, text: "MEOW-DOS 9.0  (C) 2026 CATNIP SYSTEMS" },
  { at: 1.3, text: "" },
  { at: 1.4, text: "Memory test ......... 9 lives OK" },
  { at: 1.9, text: "Headphones .......... warm" },
  { at: 2.3, text: "Keyboard ............ slept on" },
  { at: 2.7, text: "" },
  { at: 2.8, text: "Mounting drive 2026:" },
  { at: 3.2, text: `  ${found} songs found`, important: true },
  { at: 3.6, text: "  12 of 12 months OK" },
  { at: 4.1, text: "" },
  { at: 4.2, text: "C:\\> WRAPPED.EXE /USER:SIMON" },
];
const CAT_AT = 5;

export const boot: Chapter = {
  id: "boot",
  caption: HELLO,
  draw(stage) {
    const { grid } = stage;
    const content = stage.present([{ text: HELLO, start: CAT_AT + 0.4 }], {
      brightness: stage.progress(CAT_AT, 0.4),
    });
    stage.glitchAt(CAT_AT, 1);
    stage.beepAt(0.9, 880, 0.12, 0.03);
    stage.beepAt(CAT_AT, 90, 0.2, 0.05);

    let y = content.y + 1;
    const reveal = stage.progress(CAT_AT, 1);
    grid.lettering(content.x, 17, "2026", COLOR.orange, reveal);
    for (const { at, text, important } of LINES) {
      if (text) stage.noteAt(at, important ? 0.6 : 0.1);
      if (stage.time >= at) {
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
