import "server-only";
import { z } from "zod";

import { batch, query, type Value } from "@/lib/database";
import { likeContains } from "@/lib/sql";

export const CORE_CATEGORIES = {
  self: "who you are",
  style: "how you write",
  interests: "what you like",
  context: "the world you work in",
} as const;

export function describeCoreCategories(): string {
  return Object.entries(CORE_CATEGORIES)
    .map(([name, what]) => `"${name}" is ${what}`)
    .join(", ");
}
export const PEOPLE_PREFIX = "people/";
export const MAX_CONTENT_LENGTH = 300;
export const MAX_PER_CATEGORY = 25;

export const categorySchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(64)
  .regex(
    /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)?$/,
    "Use lowercase letters, digits, hyphens and underscores, with at most one slash",
  );

const LINE_BREAKS = /\r\n|[\r\n\v\f\u0085\u2028\u2029]/g;

// One line, so a note can't start a section of its own in the <memory> block.
function toOneLine(text: string): string {
  return text.replace(LINE_BREAKS, " ").trim();
}

export const contentSchema = z
  .string()
  .overwrite(toOneLine)
  .min(1)
  .max(MAX_CONTENT_LENGTH);

const COLUMNS =
  'id, category, content, created_at AS "createdAt", updated_at AS "updatedAt"';

const memorySchema = z.object({
  id: z.number(),
  category: z.string(),
  content: z.string(),
  createdAt: z.string().pipe(z.coerce.date()),
  updatedAt: z
    .string()
    .pipe(z.coerce.date())
    .nullable()
    .transform((date) => date ?? undefined),
});

export type Memory = z.infer<typeof memorySchema>;

export function peopleCategory(username: string): string | undefined {
  const slug = username
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${PEOPLE_PREFIX}${slug}` : undefined;
}

// So parallel tool calls can't both slip past a category's cap.
const countingNotes = (category: string) => ({ lock: `memories/${category}` });

export async function remember(input: {
  category: string;
  content: string;
}): Promise<{ status: "ok"; memory: Memory } | WriteMiss> {
  const category = categorySchema.parse(input.category);
  const content = contentSchema.parse(input.content);

  const [{ rows }] = await batch(
    [
      {
        sql: `INSERT INTO memories (category, content, created_at)
       SELECT $1, $2, $3
       WHERE (SELECT COUNT(*) FROM memories WHERE category = $1) < $4
       RETURNING ${COLUMNS}`,
        args: [category, content, new Date().toISOString(), MAX_PER_CATEGORY],
        rows: memorySchema,
      },
    ],
    countingNotes(category),
  );
  const memory = rows[0];
  return memory === undefined
    ? { status: "full", category }
    : { status: "ok", memory };
}

export async function recall(input: {
  category?: string | undefined;
  search?: string | undefined;
  limit?: number | undefined;
}): Promise<Memory[]> {
  const conditions: string[] = [];
  const args: Value[] = [];

  if (input.category !== undefined) {
    const category = categorySchema.parse(input.category);
    conditions.push(`category = $${args.push(category)}`);
  }
  if (input.search !== undefined) {
    conditions.push(`content ILIKE $${args.push(likeContains(input.search))}`);
  }

  const where =
    conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const { rows } = await query({
    sql: `SELECT ${COLUMNS} FROM memories
     ${where} ORDER BY created_at DESC, id DESC LIMIT $${args.length + 1}`,
    args: [...args, input.limit ?? 20],
    rows: memorySchema,
  });
  return rows;
}

export type WriteMiss =
  | { status: "stale"; current: Memory }
  | { status: "missing"; id: number }
  | { status: "full"; category: string };

export function describeMiss(miss: WriteMiss) {
  switch (miss.status) {
    case "missing":
      return {
        error: `There is no note #${miss.id} - it may have been forgotten already`,
      };
    case "full":
      return {
        error: `Category "${miss.category}" is full (${MAX_PER_CATEGORY} memories). Forget something first.`,
      };
    case "stale":
      return {
        error: `Note #${miss.current.id} has changed since you read it - work from its current text`,
        current: miss.current,
      };
  }
}

async function explainMiss(id: number): Promise<WriteMiss> {
  const { rows } = await query({
    sql: `SELECT ${COLUMNS} FROM memories WHERE id = $1`,
    args: [id],
    rows: memorySchema,
  });
  const current = rows[0];
  return current === undefined
    ? { status: "missing", id }
    : { status: "stale", current };
}

const LISTING_PREFIX = /^(?:-\s*)?#(\d+)\s+/;

// The listing shows notes as "- #id text"; a copy that kept the decoration
// should still match, and so should a note whose own text starts with "#id".
// Line breaks read as the spaces a write turns them into.
function asRead(id: number, text: string): [string, string] {
  const trimmed = toOneLine(text);
  const prefix = LISTING_PREFIX.exec(trimmed);
  const bare =
    prefix?.[1] === String(id) ? trimmed.slice(prefix[0].length) : trimmed;
  return [trimmed, bare];
}

// Writes only land against the exact text the caller read, so a note that
// changed under a parallel reply or reflection is never overwritten blindly.
export async function edit(input: {
  id: number;
  oldContent: string;
  newContent: string;
  category?: string | undefined;
}): Promise<{ status: "ok"; memory: Memory } | WriteMiss> {
  const newContent = contentSchema.parse(input.newContent);
  const category =
    input.category === undefined ? null : categorySchema.parse(input.category);
  const read = asRead(input.id, input.oldContent);
  // A move into another category counts against that category's cap.
  const [{ rows }] = await batch(
    [
      {
        sql: `UPDATE memories
       SET content = $1, category = COALESCE($2, category),
         updated_at = CASE WHEN content = $1 THEN updated_at ELSE $3 END
       WHERE id = $4 AND content = ANY($5)
         AND (COALESCE($2, category) = category
           OR (SELECT COUNT(*) FROM memories WHERE category = $2) < $6)
       RETURNING ${COLUMNS}`,
        args: [
          newContent,
          category,
          new Date().toISOString(),
          input.id,
          read,
          MAX_PER_CATEGORY,
        ],
        rows: memorySchema,
      },
    ],
    category === null ? {} : countingNotes(category),
  );
  const memory = rows[0];
  if (memory !== undefined) return { status: "ok", memory };
  const miss = await explainMiss(input.id);
  const unchanged =
    miss.status === "stale" && read.includes(miss.current.content);
  return unchanged && category !== null ? { status: "full", category } : miss;
}

export async function forget(input: {
  id: number;
  content: string;
}): Promise<{ status: "ok" } | WriteMiss> {
  const { rowsAffected } = await query({
    sql: "DELETE FROM memories WHERE id = $1 AND content IN ($2, $3)",
    args: [input.id, ...asRead(input.id, input.content)],
  });
  return rowsAffected > 0 ? { status: "ok" } : explainMiss(input.id);
}

const notesIn = (categories: readonly string[]) => ({
  sql: `SELECT ${COLUMNS} FROM memories
     WHERE category = ANY($1)
     ORDER BY created_at, id`,
  args: [categories],
  rows: memorySchema,
});

const countSchema = z.object({ category: z.string(), count: z.number() });

const byCategory = (notes: Memory[]) =>
  Map.groupBy(notes, (note) => note.category);

export async function readPersonNotes(username: string): Promise<Memory[]> {
  const category = peopleCategory(username);
  if (category === undefined) return [];
  return (await query(notesIn([category]))).rows;
}

export async function forgetPerson(username: string): Promise<number> {
  const category = peopleCategory(username);
  if (category === undefined) return 0;
  const { rowsAffected } = await query({
    sql: "DELETE FROM memories WHERE category = $1",
    args: [category],
  });
  return rowsAffected;
}

function renderCategory(category: string, memories: Memory[]): string {
  const lines = memories.map((memory) => `- #${memory.id} ${memory.content}`);
  if (lines.length === 0) lines.push("(nothing yet)");
  return [`## ${category}`, ...lines].join("\n");
}

/** The core categories and the participants' people/* notes: what a chat shows in full. */
export function chatCategories(participants: string[]): string[] {
  const people = participants
    .map(peopleCategory)
    .filter((category) => category !== undefined);
  return [...new Set([...Object.keys(CORE_CATEGORIES), ...people])];
}

/** The notes in `shown`, and with `index` the other categories by name, for a bot that can recall them. */
export async function buildMemoryContext(
  shown: readonly string[],
  { index = true }: { index?: boolean } = {},
): Promise<string> {
  const shownNotes = notesIn(shown);
  const [{ rows: memoryRows }, counts] = await batch(
    index
      ? [
          shownNotes,
          {
            sql: "SELECT category, COUNT(*) AS count FROM memories GROUP BY category ORDER BY category",
            rows: countSchema,
          },
        ]
      : [shownNotes],
  );

  const notes = byCategory(memoryRows);
  const sections = shown.map((category) =>
    renderCategory(category, notes.get(category) ?? []),
  );

  const others = (counts?.rows ?? [])
    .filter(({ category }) => !shown.includes(category))
    .map(({ category, count }) => `${category} (${count})`);
  if (others.length > 0) {
    sections.push(
      `Other categories, use recall to read them: ${others.join(", ")}`,
    );
  }

  return `<memory>\n${sections.join("\n\n")}\n</memory>`;
}

// The bot's own notes, shown on its page; people/* and context stay private.
export const PUBLIC_CATEGORIES = [
  "self",
  "style",
  "interests",
] as const satisfies (keyof typeof CORE_CATEGORIES)[];

export type PublicCategory = (typeof PUBLIC_CATEGORIES)[number];

export async function readPublicNotes(): Promise<
  Record<PublicCategory, Memory[]>
> {
  const notes = byCategory((await query(notesIn(PUBLIC_CATEGORIES))).rows);
  return Object.fromEntries(
    PUBLIC_CATEGORIES.map((category) => [category, notes.get(category) ?? []]),
  ) as Record<PublicCategory, Memory[]>;
}
