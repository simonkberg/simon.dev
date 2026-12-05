import { AsyncLocalStorage } from "node:async_hooks";
import { mkdir, writeFile } from "node:fs/promises";

import { expect, it, vi } from "vitest";

import {
  type CommentaryPage,
  compose,
  parsePage,
  slotOf,
} from "@/lib/commentary";
import { log } from "@/lib/log";
import { periods } from "@/lib/periods";

import { variants } from "./commentary.variants";

// A spread of time travel days: a busy one, a quiet one, one with nothing played.
const DAYS = [
  "2012-10-28",
  "2016-11-02",
  "2019-03-04",
  "2021-10-27",
  "2024-06-14",
  "2025-11-20",
];

const now = new Date();
const pages = (
  process.env["EVAL_PAGES"]?.split(",") ?? [...periods, "on-this-day", ...DAYS]
).map((value) => {
  const page = parsePage(value, now);
  if (page === undefined) throw new Error(`Not a commentary page: ${value}`);
  return page;
});
const runs = Number(process.env["EVAL_RUNS"] ?? 1);

type Take = { text: string; tools: string[] };

const toolCalls = new AsyncLocalStorage<string[]>();

async function take(page: CommentaryPage, prompt: string): Promise<Take> {
  const slot = slotOf(page, now);
  if (slot === undefined) throw new Error(`${page} is still taking plays`);
  const tools: string[] = [];
  const text = await toolCalls.run(tools, () => compose(page, slot, prompt));
  return { text, tools };
}

const quote = (text: string) => text.replaceAll("\n", " ");

it("writes every variant's takes side by side", async () => {
  // Takes run at once, so each one's tool calls are told apart by the async context they log from.
  vi.spyOn(log, "info").mockImplementation((...args: unknown[]) => {
    const [fields, message] = args;
    if (message === "simon-bot tool call") {
      const { tool, input } = fields as { tool: string; input: unknown };
      toolCalls.getStore()?.push(`${tool} ${JSON.stringify(input)}`);
    }
  });
  const names = Object.keys(variants);
  const jobs = pages.flatMap((page) =>
    names.flatMap((name) =>
      Array.from({ length: runs }, () =>
        take(page, variants[name] ?? "").then(
          (result) => ({ page, name, result }),
          (err: unknown) => ({
            page,
            name,
            result: { text: `failed: ${String(err)}`, tools: [] },
          }),
        ),
      ),
    ),
  );
  const results = await Promise.all(jobs);

  const lines = [`# Commentary eval, ${now.toISOString()}`, ""];
  for (const page of pages) {
    lines.push(`## ${page}`, "");
    for (const { name, result } of results.filter((r) => r.page === page)) {
      lines.push(`- **${name}:** ${quote(result.text)}`);
      for (const tool of result.tools) lines.push(`  - \`${tool}\``);
    }
    lines.push("");
  }
  await mkdir("evals/out", { recursive: true });
  const file = `evals/out/commentary-${now.toISOString().replaceAll(":", "-")}.md`;
  await writeFile(file, lines.join("\n"));
  console.log(`Wrote ${file}`);

  expect(results.filter((r) => r.result.text.startsWith("failed:"))).toEqual(
    [],
  );
});
