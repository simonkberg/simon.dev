import { vi } from "vitest";

vi.mock(import("server-only"), () => ({}));

// Outside Next there is no cache to configure, so every read goes to the database.
vi.mock(import("next/cache"), () => ({
  cacheLife: () => {},
  cacheTag: () => {},
  refresh: () => {},
}));
