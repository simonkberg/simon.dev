"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useReducer, useRef } from "react";

import { vt323 } from "../assets/font";
import { chapters, FAKE_ENDING } from "../lib/chapters";
import { Player } from "../lib/Player";

import styles from "./Wrapped.module.css";

interface State {
  picture: "drawn" | "unavailable";
  chapter: number;
  sound: boolean;
}

type Action =
  | { type: "nextPressed" }
  | { type: "backPressed" }
  | { type: "soundToggled" }
  | { type: "pictureFailed" };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "nextPressed":
      return { ...state, chapter: (state.chapter + 1) % chapters.length };
    case "backPressed":
      return { ...state, chapter: Math.max(0, state.chapter - 1) };
    case "soundToggled":
      return { ...state, sound: !state.sound };
    case "pictureFailed":
      return { ...state, picture: "unavailable", sound: false };
  }
}

const NEXT_KEYS = [" ", "Enter", "ArrowRight", "PageDown"];
const BACK_KEYS = ["ArrowLeft", "PageUp"];
const PRESS_KEYS = [" ", "Enter"];

const isControl = (target: EventTarget | null) =>
  target instanceof Element && target.closest("a, button") !== null;

export const Wrapped = () => {
  const [state, dispatch] = useReducer(reducer, {
    picture: "drawn",
    chapter: 0,
    sound: false,
  });
  const screen = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(null);
  const chapter = chapters[state.chapter];

  const createPlayer = useEffectEvent((host: HTMLElement) => {
    if (!chapter) return undefined;
    const created = new Player(host, chapter);
    created.play(vt323.style.fontFamily).catch((error: unknown) => {
      reportError(error);
      dispatch({ type: "pictureFailed" });
    });
    if (state.sound) created.setSound(true);
    return created;
  });

  useEffect(() => {
    const host = screen.current;
    if (state.picture === "unavailable" || !host) return undefined;
    const created = createPlayer(host) ?? null;
    player.current = created;
    // A bigger target for what the Next button and the keys do.
    const onClick = () => dispatch({ type: "nextPressed" });
    host.addEventListener("click", onClick);
    return () => {
      host.removeEventListener("click", onClick);
      created?.dispose();
      player.current = null;
    };
  }, [state.picture]);

  useEffect(() => {
    if (chapter) player.current?.show(chapter);
  }, [chapter]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { key, target, repeat } = event;
      if (event.ctrlKey || event.metaKey || event.altKey || repeat) return;
      if (PRESS_KEYS.includes(key) && isControl(target)) return;
      if (NEXT_KEYS.includes(key)) dispatch({ type: "nextPressed" });
      else if (BACK_KEYS.includes(key)) dispatch({ type: "backPressed" });
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const toggleSound = () => {
    player.current?.setSound(!state.sound);
    dispatch({ type: "soundToggled" });
  };

  // December stays out of the count until the show gets there.
  const length =
    state.chapter <= FAKE_ENDING ? FAKE_ENDING + 1 : chapters.length;
  const isLast = state.chapter === chapters.length - 1;
  const unavailable = state.picture === "unavailable";

  return (
    <div className={`${styles["wrapped"]} ${vt323.className}`}>
      <h1 className="visually-hidden">Simon&apos;s 2026 in music</h1>
      <div className={styles["screen"]}>
        {!unavailable && <div ref={screen} className={styles["canvas"]} />}
        <p
          className={unavailable ? styles["caption"] : "visually-hidden"}
          aria-live="polite"
        >
          {chapter?.caption}
        </p>
      </div>
      <div className={styles["controls"]}>
        <Link href="/">Exit</Link>
        {!unavailable && (
          <button
            type="button"
            aria-pressed={state.sound}
            onClick={toggleSound}
          >
            Sound
          </button>
        )}
        <span className={styles["progress"]}>
          {state.chapter + 1}/{length}
        </span>
        <button
          type="button"
          disabled={state.chapter === 0}
          onClick={() => dispatch({ type: "backPressed" })}
        >
          Back
        </button>
        <button type="button" onClick={() => dispatch({ type: "nextPressed" })}>
          {isLast ? "Again" : "Next"}
        </button>
      </div>
    </div>
  );
};
