import type { Metadata } from "next";

import { ExternalLink } from "@/components/ExternalLink";
import { Heading } from "@/components/Heading";
import { Page } from "@/components/Page";
import { config } from "@/config";
import { PeriodSelector } from "@/listening/components/PeriodSelector";

import { Wrapped } from "./components/Wrapped";

export const prefetch = "partial";

export const metadata: Metadata = { title: "Listening - 2026 wrapped" };

export default function WrappedPage() {
  return (
    <Page section="Listening">
      <section>
        <p>
          My 2026 in music, told by a cat with my data from{" "}
          <ExternalLink
            href={`https://www.last.fm/user/${config.lastfmUsername}`}
          >
            Last.fm
          </ExternalLink>
          .
        </p>
      </section>

      <PeriodSelector current="wrapped" />

      <section>
        <Heading level={2}>2026 Wrapped</Heading>
        <Wrapped />
      </section>
    </Page>
  );
}
