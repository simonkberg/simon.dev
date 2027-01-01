import type { Metadata } from "next";

import { Wrapped } from "./components/Wrapped";

export const metadata: Metadata = {
  title: "2026 wrapped",
  description: "Simon's year in music, told by a cat in an old computer",
};

export default function WrappedPage() {
  return <Wrapped />;
}
