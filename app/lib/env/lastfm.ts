import z from "zod";

import { defineEnv } from "./define";

export const lastfmEnv = defineEnv(
  { LAST_FM_API_KEY: z.string().min(1, "LAST_FM_API_KEY is required") },
  { LAST_FM_API_KEY: process.env["LAST_FM_API_KEY"] },
);
