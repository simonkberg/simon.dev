import z from "zod";

import { defineEnv } from "./define";

export const anthropicEnv = defineEnv(
  { ANTHROPIC_API_KEY: z.string().min(1, "ANTHROPIC_API_KEY is required") },
  { ANTHROPIC_API_KEY: process.env["ANTHROPIC_API_KEY"] },
);
