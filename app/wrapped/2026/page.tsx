import type { Metadata } from "next";

import { Wrapped } from "./components/Wrapped";

export const metadata: Metadata = { title: "2026 wrapped" };

export default function WrappedPage() {
  return <Wrapped />;
}
