import { COLOR } from "../glyphs";
import type { Chapter } from "../Stage";
import { wrap } from "../text";

const ERROR = [
  "A fatal exception has occurred in module CAT.",
  "Cause: too many feelings. December had more emo and folk punk than the other eleven months put together.",
  "* Press Next to hug the cat",
  "* Press it twice to pretend you are fine",
];

export const crash: Chapter = {
  id: "crash",
  caption: ERROR.slice(0, 2).join(" "),
  draw(stage) {
    const { grid } = stage;
    grid.backdrop(COLOR.blue);
    stage.glitchAt(0, 1);
    stage.beepAt(0, 60, 0.4, 0.06);
    const x = grid.vertical ? 3 : 14;
    const width = grid.width - x * 2;
    grid.lettering(x, 4, "(x.x)", COLOR.white);
    const bg = COLOR.blue;
    let y = 12;
    let typed = (stage.time - 0.3) * 90;
    for (const paragraph of ERROR) {
      for (const line of wrap(paragraph, width)) {
        const shown = stage.still ? line.length : Math.max(0, typed);
        grid.text(x, y, line.slice(0, shown), { fg: COLOR.white, bg });
        typed -= line.length;
        y += 1;
      }
      y += 1;
    }
    grid.status("SYSTEM HALTED");
  },
};
