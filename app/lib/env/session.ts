import z from "zod";

import { defineEnv } from "./define";

export const sessionEnv = defineEnv(
  {
    SESSION_SECRET: z.preprocess(
      (value) =>
        process.env.NODE_ENV === "development" && value == null
          ? "unsafe_dev_secret"
          : value,
      z.string().min(1, "SESSION_SECRET is required"),
    ),
    // Still accepted on read while sessions move to a rotated SESSION_SECRET.
    SESSION_SECRET_PREVIOUS: z.string().optional(),
  },
  {
    SESSION_SECRET: process.env["SESSION_SECRET"],
    SESSION_SECRET_PREVIOUS: process.env["SESSION_SECRET_PREVIOUS"],
  },
);
