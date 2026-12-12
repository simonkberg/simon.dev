"use client";

import { Suspense, use, useEffect } from "react";

import {
  type GetRecentTracksResult,
  refreshRecentTracks,
} from "@/actions/listening";
import { RelativeTime } from "@/components/RelativeTime";
import { Subtitle } from "@/components/Subtitle";

const minute = 60_000;
// The sync checks this often while a track plays, so its end shows up soon after.
const playingInterval = 15_000;

export interface RecentTracksListProps {
  recentTracks: Promise<GetRecentTracksResult>;
}

export const RecentTracksList = ({ recentTracks }: RecentTracksListProps) => {
  const result = use(recentTracks);
  const playing =
    result.status === "ok" && result.tracks.some((track) => track.nowPlaying);

  useEffect(() => {
    const interval = setInterval(
      () => void refreshRecentTracks(),
      playing ? playingInterval : minute,
    );
    return () => clearInterval(interval);
  }, [playing]);

  if (result.status === "error") {
    return <p>Recently played tracks are temporarily unavailable :(</p>;
  }

  return (
    <ul className="recent-tracks">
      {result.tracks.map((track) => (
        <li key={`${track.name}-${track.playedAt?.getTime()}`}>
          <>{track.name}</> &ndash; <em>{track.artist}</em>{" "}
          {track.loved ? " ❤ " : ""}
          {track.nowPlaying ? (
            <Subtitle className="now-playing">(Now playing)</Subtitle>
          ) : track.playedAt ? (
            <Subtitle>
              (
              <Suspense fallback="Loading">
                <RelativeTime date={track.playedAt} />
              </Suspense>
              )
            </Subtitle>
          ) : null}
        </li>
      ))}
    </ul>
  );
};
