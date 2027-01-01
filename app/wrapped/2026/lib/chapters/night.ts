import { night } from "../data";
import { COLOR, SONG_COLORS } from "../glyphs";
import type { Chapter } from "../Stage";
import { truncate } from "../text";

const START = 1;
const PLAYS_PER_SECOND = 4;

/** The note each song plays as its rings pass. */
const NOTES = [262, 330, 392, 440, 523];

const loops = night.order.filter((song) => song >= 0).length;
const from = night.times[0] ?? "";
const to = night.times.at(-1) ?? "";

const SPEECH = `${loops} plays of five songs. You fell asleep with the music on. Nobody heard the end of it but me.`;

export const nightChapter: Chapter = {
  id: "night",
  caption: `The night of 1 June, from ${from} to ${to}. ${SPEECH}`,
  draw(stage) {
    const { grid, time } = stage;
    // It runs on past the last play, back into the dark.
    const position = stage.still
      ? night.order.length
      : Math.max(0, time - START) * PLAYS_PER_SECOND;
    const current = Math.min(night.order.length - 1, Math.floor(position));
    const done = position >= night.order.length;
    stage.scene = { name: "tunnel", uniforms: { position } };

    const clock = night.times[current] ?? "";
    grid.lettering(2, 1, clock, COLOR.white);
    const date = clock > "12:00" ? "1 June" : "2 June";
    grid.text(2, 7, `${date}, everyone is asleep`, { fg: COLOR.silver });

    const names = 24;
    const top = grid.height - (grid.vertical ? 16 : 9);
    const heard = night.order.slice(0, current + 1);
    night.songs.forEach(({ title }, song) => {
      const color = SONG_COLORS[song];
      const frequency = NOTES[song];
      const plays = heard.filter((played) => played === song).length;
      const playing = !done && heard.at(-1) === song;
      const y = top + song;
      const fg = playing ? COLOR.white : color;
      grid.text(2, y, truncate(title, names).padEnd(names), {
        fg,
        bg: COLOR.black,
      });
      grid.text(3 + names, y, `${"▀".repeat(plays / 2)} ${plays}`, {
        fg: color,
        bg: COLOR.black,
      });
      if (playing && frequency !== undefined) {
        stage.beepAt(START + current / PLAYS_PER_SECOND, frequency, 0.1);
      }
    });
    const seconds = night.order.length / PLAYS_PER_SECOND;
    stage.aside({ text: SPEECH, start: stage.after(START, seconds) });
    grid.status("Every ring is one play");
  },
};
