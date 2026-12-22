"use client";

import Link from "next/link";
import {
  type CSSProperties,
  type PointerEvent,
  type PropsWithChildren,
  use,
  useEffect,
  useEffectEvent,
  useRef,
} from "react";

import type { BucketTopArtist, ScrobbleCount } from "@/actions/listening";
import { hasModifier } from "@/components/chat/arrowFocus";
import { Skeleton, SkeletonStatus } from "@/components/Skeleton";
import {
  addDays,
  type Day,
  dayInMonth,
  firstDay,
  firstOfMonth,
  firstYear,
  fullDayLabel,
  inHistory,
  january,
  lastOfMonth,
  monthIndex,
  monthOf,
} from "@/lib/dates";
import { barHeights, lanes } from "@/lib/scrobbleChart";

import { href } from "../href";
import { MonthDaysSkeleton } from "./MonthDays";
import { TravelContext } from "./Travel";

export interface TimeTravelProps extends PropsWithChildren {
  today: Promise<Day>;
  // Each undefined when it failed to load.
  months: Promise<readonly ScrobbleCount[] | undefined>;
  years: Promise<readonly BucketTopArtist[] | undefined>;
}

interface Era {
  name: string;
  first: number;
  last: number;
}

// Each year's top artist, as runs of months.
const eras = (years: readonly BucketTopArtist[], months: number): Era[] =>
  lanes(
    years.map(({ label }) => ({ label, count: 0, current: false })),
    years,
  )
    .flatMap(({ name, runs }) =>
      runs.map(({ first, last }) => ({
        name,
        first: Math.max(january(firstYear + first), 0),
        last: Math.min(january(firstYear + last) + 11, months - 1),
      })),
    )
    .toSorted((a, b) => a.first - b.first);

// Left and Right step a day anywhere on the page; the days' strip also takes the slider's month keys.
function keyedDay(key: string, from: Day, inDays: boolean): Day | undefined {
  if (key === "ArrowLeft") return addDays(from, -1);
  if (key === "ArrowRight") return addDays(from, 1);
  if (!inDays) return undefined;
  switch (key) {
    case "ArrowUp":
    case "PageUp":
      return dayInMonth(monthIndex(from) + 1, from);
    case "ArrowDown":
    case "PageDown":
      return dayInMonth(monthIndex(from) - 1, from);
    case "Home":
      return firstOfMonth(monthOf(from));
    case "End":
      return lastOfMonth(monthOf(from));
    default:
      return undefined;
  }
}

// Where the key is already someone else's: typing, or a control with arrow keys of its own.
const ownKeys = [
  "input",
  "select",
  "textarea",
  '[contenteditable]:not([contenteditable="false"])',
  ...["slider", "tablist", "listbox", "menu", "radiogroup", "grid", "tree"].map(
    (role) => `[role="${role}"]`,
  ),
].join(", ");

interface StepProps {
  to: Day | undefined;
  label: string;
  glyph: string;
}

const Step = ({ to, label, glyph }: StepProps) => {
  const { travel } = use(TravelContext);
  return to ? (
    <Link
      href={href(to)}
      replace
      scroll={false}
      aria-label={label}
      onNavigate={(event) => travel(event, to)}
    >
      {glyph}
    </Link>
  ) : (
    <span aria-hidden="true">{glyph}</span>
  );
};

/** The month tape, kept in the layout so it stays put as the days' pages come and go. */
export const TimeTravel = ({
  today: todayPromise,
  months,
  years,
  children,
}: TimeTravelProps) => {
  const today = use(todayPromise);
  const counts = use(months);
  const tops = use(years);
  const { date, target, going, scrub, release, cancel } = use(TravelContext);
  const slider = useRef<HTMLInputElement>(null);

  // The day's page answers 404 for anything else, so there's nothing to show.
  const day = date === undefined ? undefined : inHistory(date, today);
  const within = (next: Day) => {
    if (next < firstDay) return firstDay;
    return next > today ? today : next;
  };

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    const from = target ?? day;
    if (
      from === undefined ||
      counts === undefined ||
      event.defaultPrevented ||
      hasModifier(event) ||
      !(event.target instanceof Element) ||
      event.target.closest(ownKeys)
    ) {
      return;
    }
    const inDays = event.target.closest(".time-travel-days") !== null;
    const next = keyedDay(event.key, from, inDays);
    if (next === undefined) return;
    const to = within(next);
    // In the strip every key is taken, so Up and Down don't also scroll at the ends.
    if (inDays || to !== from) event.preventDefault();
    if (to !== from) scrub(to, false, inDays);
  });
  useEffect(() => {
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (day === undefined) return null;

  if (counts === undefined) {
    return <p>Time travel is temporarily unavailable :(</p>;
  }

  const shown = target ?? day;
  const at = monthIndex(shown);
  // The first month starts at the first scrobble, the last ends today.
  const travelTo = (index: number) => within(dayInMonth(index, going ?? day));
  const heights = barHeights(counts);
  const runs = tops ? eras(tops, counts.length) : [];
  const era = runs.find(({ first, last }) => at >= first && at <= last);
  const before = addDays(shown, -1);
  const after = addDays(shown, 1);

  // Only the press the tape captured moves or ends the scrub.
  const whileHeld =
    (handle: (event: PointerEvent<HTMLElement>) => void) =>
    (event: PointerEvent<HTMLElement>) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) handle(event);
    };
  // The month under the pointer, wherever it has dragged to.
  const scrubTo = (event: PointerEvent<HTMLElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    const index = Math.floor(((event.clientX - left) / width) * counts.length);
    const month = Math.min(Math.max(index, 0), counts.length - 1);
    if (month !== at) scrub(travelTo(month), true);
  };

  return (
    <div
      className="time-travel"
      style={{ "--months": counts.length, "--at": at } as CSSProperties}
    >
      <div className="time-travel-readout">
        <Step
          to={before >= firstDay ? before : undefined}
          label="Day before"
          glyph="‹"
        />
        <output>{fullDayLabel(shown)}</output>
        <Step
          to={after <= today ? after : undefined}
          label="Day after"
          glyph="›"
        />
      </div>

      {/* Pointer Events rather than the range's own drag, which an iPad's touch didn't scrub. */}
      <div
        className="time-travel-tape"
        onPointerDown={(event) => {
          // A second finger joins no scrub of its own.
          if (event.button !== 0 || !event.isPrimary) return;
          // Else the press moves focus off the slider, and keys stop working.
          event.preventDefault();
          event.currentTarget.setPointerCapture(event.pointerId);
          slider.current?.focus({ preventScroll: true });
          scrubTo(event);
        }}
        onPointerMove={whileHeld(scrubTo)}
        onPointerUp={whileHeld(release)}
        // The browser took the touch to scroll the page.
        onPointerCancel={whileHeld(cancel)}
      >
        <ol aria-hidden="true">
          {counts.map(({ label }, index) => (
            <li
              key={label}
              style={
                { "--value": heights[index], "--index": index } as CSSProperties
              }
              data-active={index === at || undefined}
            />
          ))}
        </ol>
        <span className="time-travel-head" aria-hidden="true" />
        <input
          ref={slider}
          type="range"
          min={0}
          max={counts.length - 1}
          value={at}
          aria-label="Month"
          aria-valuetext={counts[at]?.label}
          onChange={(event) =>
            scrub(travelTo(Number(event.target.value)), false)
          }
        />
      </div>

      <ol className="time-travel-years" aria-hidden="true">
        {counts.flatMap(({ label }, index) => {
          const year =
            firstYear + Math.floor((index - january(firstYear)) / 12);
          return index === january(year) ? (
            <li
              key={label}
              style={{ "--index": index } as CSSProperties}
              data-odd={year % 2 === 1 || undefined}
            >
              {String(year).slice(-2)}
            </li>
          ) : (
            []
          );
        })}
      </ol>

      {children}

      {era && (
        <>
          <ol className="time-travel-eras" aria-hidden="true">
            {runs.map((run) => (
              <li
                key={run.first}
                style={
                  { "--first": run.first, "--last": run.last } as CSSProperties
                }
                data-active={run === era || undefined}
              />
            ))}
          </ol>
          <p
            className="time-travel-era"
            style={{ "--first": era.first } as CSSProperties}
          >
            <span>era · {era.name}</span>
          </p>
        </>
      )}
    </div>
  );
};

// Laid out like the tape, so it keeps its size as the tape arrives.
export const TimeTravelSkeleton = () => (
  <SkeletonStatus>
    <div className="time-travel" aria-hidden="true">
      <div className="time-travel-readout">
        <Step to={undefined} label="Day before" glyph="‹" />
        <output>
          <Skeleton width={16} />
        </output>
        <Step to={undefined} label="Day after" glyph="›" />
      </div>
      <div className="time-travel-tape" />
      <ol className="time-travel-years" />
      <MonthDaysSkeleton />
      <ol className="time-travel-eras" />
      <p className="time-travel-era">
        <span>
          <Skeleton width={24} />
        </span>
      </p>
    </div>
  </SkeletonStatus>
);
