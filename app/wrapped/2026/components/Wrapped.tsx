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
const SCROLL_KEYS = [" ", "PageDown", "PageUp"];

const isControl = (target: EventTarget | null) =>
  target instanceof Element && target.closest("a, button") !== null;

export const Wrapped = () => {
  const [state, dispatch] = useReducer(reducer, {
    picture: "drawn",
    chapter: 0,
    sound: false,
  });
  const screen = useRef<HTMLDivElement>(null);
  const caption = useRef<HTMLParagraphElement>(null);
  const player = useRef<Player>(null);
  const chapter = chapters[state.chapter];
  const unavailable = state.picture === "unavailable";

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
    if (unavailable || !host) return undefined;
    const created = createPlayer(host) ?? null;
    player.current = created;
    const onClick = () => dispatch({ type: "nextPressed" });
    host.addEventListener("click", onClick);
    return () => {
      host.removeEventListener("click", onClick);
      created?.dispose();
      player.current = null;
    };
  }, [unavailable]);

  useEffect(() => {
    if (chapter) player.current?.show(chapter);
    caption.current?.scrollTo(0, 0);
  }, [chapter]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const { key, target, repeat, ctrlKey, metaKey, altKey, shiftKey } = event;
      const isNext = NEXT_KEYS.includes(key);
      if (!isNext && !BACK_KEYS.includes(key)) return;
      if (PRESS_KEYS.includes(key) && isControl(target)) {
        // A button held down with Enter would click over and over.
        if (repeat) event.preventDefault();
        return;
      }
      if (ctrlKey || metaKey || altKey || shiftKey) return;
      event.preventDefault();
      if (unavailable && SCROLL_KEYS.includes(key)) {
        // The browser would only scroll the text if it had focus.
        const page = (caption.current?.clientHeight ?? 0) * 0.9;
        caption.current?.scrollBy({ top: isNext ? page : -page });
        return;
      }
      if (repeat) return;
      dispatch({ type: isNext ? "nextPressed" : "backPressed" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [unavailable]);

  const toggleSound = () => {
    player.current?.setSound(!state.sound);
    dispatch({ type: "soundToggled" });
  };

  // December stays out of the count until the show gets there.
  const length =
    state.chapter <= FAKE_ENDING ? FAKE_ENDING + 1 : chapters.length;
  const isLast = state.chapter === chapters.length - 1;

  return (
    <div className={`${styles["wrapped"]} ${vt323.className}`}>
      <h1 className="visually-hidden">Simon&apos;s 2026 in music</h1>
      <div className={styles["screen"]}>
        {!unavailable && <div ref={screen} className={styles["canvas"]} />}
        <p
          ref={caption}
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
