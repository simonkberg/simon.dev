import { COMMENTARY_PROMPT } from "@/lib/commentary";

/** The prompts a run compares, by name: add one beside the current prompt to try it. */
export const variants: Record<string, string> = { current: COMMENTARY_PROMPT };
