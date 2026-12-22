import { z } from "zod";

/** A pattern for `ILIKE` that matches text containing `text`, wildcards included. */
export const likeContains = (text: string) =>
  `%${text.replaceAll(/[\\%_]/g, "\\$&")}%`;

/** A column of epoch milliseconds. */
export const epochMs = z.number().pipe(z.coerce.date());
