"use client";

import {
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useEffectEvent,
  useReducer,
  useRef,
} from "react";

import { hasModifier } from "@/components/chat/arrowFocus";

import { vt323 } from "../assets/font";
import { chapters } from "../lib/chapters";
import { Player } from "../lib/Player";

interface State {
  picture: "drawn" | "unavailable";
  chapter: number;
  /** Waiting for the browser, which allows sound from the first click or key press. */
  sound: "off" | "waiting" | "playing";
}

type Action =
  | { type: "nextPressed" }
  | { type: "backPressed" }
  | { type: "soundPressed" }
  | { type: "soundChanged"; audible: boolean }
  | { type: "pictureFailed" };

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "nextPressed":
      return { ...state, chapter: (state.chapter + 1) % chapters.length };
    case "backPressed":
      return { ...state, chapter: Math.max(0, state.chapter - 1) };
    case "soundPressed":
      return { ...state, sound: state.sound === "playing" ? "off" : "waiting" };
    case "soundChanged":
      if (state.sound === "off") return state;
      return { ...state, sound: action.audible ? "playing" : "waiting" };
    case "pictureFailed":
      return { ...state, picture: "unavailable" };
  }
}

// A button held down with Enter would click over and over.
const ignoreRepeat = (event: ReactKeyboardEvent) => {
  if (event.repeat && event.key === "Enter") event.preventDefault();
};

export const Wrapped = () => {
  const [state, dispatch] = useReducer(reducer, {
    picture: "drawn",
    chapter: 0,
    sound: "waiting",
  });
  const screen = useRef<HTMLDivElement>(null);
  const player = useRef<Player>(null);
  const chapter = chapters[state.chapter];
  const unavailable = state.picture === "unavailable";

  const createPlayer = useEffectEvent((host: HTMLElement) => {
    if (!chapter) return undefined;
    const created = new Player(host, chapter, (audible) =>
      dispatch({ type: "soundChanged", audible }),
    );
    created.play(vt323.style.fontFamily).catch((error: unknown) => {
      reportError(error);
      dispatch({ type: "pictureFailed" });
    });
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
  }, [chapter]);

  const wantsSound = state.sound !== "off";
  useEffect(() => {
    player.current?.setSound(wantsSound);
  }, [wantsSound]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || hasModifier(event)) return;
      if (event.key === "ArrowRight") dispatch({ type: "nextPressed" });
      if (event.key === "ArrowLeft") dispatch({ type: "backPressed" });
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const isLast = state.chapter === chapters.length - 1;

  return (
    <div className="wrapped">
      {!unavailable && <div ref={screen} className="wrapped-screen" />}
      <p
        className={unavailable ? undefined : "visually-hidden"}
        aria-live="polite"
      >
        {chapter?.caption}
      </p>
      <div className="wrapped-controls">
        <button
          type="button"
          className="link"
          disabled={state.chapter === 0}
          onKeyDown={ignoreRepeat}
          onClick={() => dispatch({ type: "backPressed" })}
        >
          Back
        </button>
        <span>
          {state.chapter + 1}/{chapters.length}
        </span>
        <button
          type="button"
          className="link"
          onKeyDown={ignoreRepeat}
          onClick={() => dispatch({ type: "nextPressed" })}
        >
          {isLast ? "Again" : "Next"}
        </button>
        {!unavailable && (
          <button
            type="button"
            className="link"
            aria-pressed={state.sound === "playing"}
            onKeyDown={ignoreRepeat}
            onClick={() => dispatch({ type: "soundPressed" })}
          >
            Sound
          </button>
        )}
      </div>
    </div>
  );
};
