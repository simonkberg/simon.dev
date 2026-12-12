"use client";

import Link from "next/link";
import { type CSSProperties, use, useEffect, useRef } from "react";

import type { ScrobbleCount } from "@/actions/listening";
import { addDays, firstOfMonth, type Month, monthOf } from "@/lib/dates";
import { formatPlays } from "@/lib/formatNumber";
import { barHeights } from "@/lib/scrobbleChart";

import { href } from "../href";
import { TravelContext, TravelPending } from "./Travel";

export interface MonthDaysProps {
  month: Month;
  // Undefined when they failed to load.
  days: readonly ScrobbleCount[] | undefined;
}

/** The day's month under the tape, a link to each of its days. */
export const MonthDays = ({ month, days }: MonthDaysProps) => {
  const { date, target, travel, claimFocus } = use(TravelContext);
  const currentLink = useRef<HTMLAnchorElement>(null);
  // A day the page is travelling to within the month is already here.
  const shown = target && monthOf(target) === month ? target : date;

  // Keys move focus along with the day, into the next month's strip once it arrives.
  useEffect(() => {
    // A month left behind still sees the new date, but the day isn't its own.
    if (shown?.slice(0, 7) !== month || !currentLink.current) return;
    if (!claimFocus(shown)) return;
    const focused = document.activeElement;
    // Unless focus has moved on elsewhere since.
    if (focused === document.body || focused?.closest(".time-travel-days")) {
      currentLink.current.focus({ preventScroll: true });
    }
  }, [shown, month, claimFocus]);

  if (days === undefined) {
    return <p>This month’s days are temporarily unavailable :(</p>;
  }
  const dayOfMonth = Number(shown?.slice(8));
  const heights = barHeights(days);
  const first = firstOfMonth(month);

  return (
    <TravelPending of="month">
      <ol
        className="time-travel-days"
        style={{ "--days": days.length } as CSSProperties}
        aria-label="Days"
      >
        {days.map(({ label, count }, index) => {
          const day = addDays(first, index);
          const number = Number(day.slice(8));
          const current = day === shown;
          // The first day and every week's, unless it would crowd the current one's.
          const tick =
            current ||
            ((index === 0 || (number - 1) % 7 === 0) &&
              Math.abs(number - dayOfMonth) > 1);
          return (
            <li
              key={label}
              style={
                { "--value": heights[index], "--index": index } as CSSProperties
              }
              data-active={current || undefined}
              data-tick={tick || undefined}
            >
              <Link
                ref={current ? currentLink : undefined}
                href={href(day)}
                replace
                scroll={false}
                // One stop for the strip; the arrow keys move along it.
                tabIndex={current ? 0 : -1}
                aria-current={current ? "date" : undefined}
                onNavigate={(event) => travel(event, day)}
              >
                <span className="visually-hidden">{`${label}: ${formatPlays(count)}`}</span>
              </Link>
              <span className="time-travel-tick" aria-hidden="true">
                {number}
              </span>
            </li>
          );
        })}
      </ol>
    </TravelPending>
  );
};

// One day: its bar and hidden tick give the strip its height.
export const MonthDaysSkeleton = () => (
  <ol className="time-travel-days" style={{ "--days": 1 } as CSSProperties}>
    <li>
      <span />
      <span className="time-travel-tick">1</span>
    </li>
  </ol>
);
