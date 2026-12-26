<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# AGENTS.md

Simon's personal site: Next.js 16 (App Router, Cache Components, React Compiler) on Bun 1.5, with a Discord-backed chat, simon-bot (Claude), Last.fm listening pages and WakaTime stats. Postgres is the only datastore. Deployed as a standalone Docker image on Railway. `CLAUDE.md` is a symlink to this file.

## Commands

- `bun lint` (runs the script: `bun check`, `bun lint` and `bun fmt` in parallel; seconds) and `bun lint:fix`. `bun lint --no-script` is the linter alone. Both are configured in `bunfig.toml`.
- `bun run test` (`bun:test`, a worker per core), or `bun test path/to/file.test.ts` for one file
- `bun dev`, `bun run build` (needs every env var). `bun build` and `bun test` are Bun's own commands, not the scripts.

Lint and test need no env vars. Use `bun typegen`, not a bare `next typegen` or `next build`: those fail the Zod env check.

CI runs `.github/scripts/peers.ts`, as Bun installs a peer that is out of range silently. If a library's range is only stale upstream, allow it in the script's `STALE`; otherwise hold the peer back.

## Deploy and config

- The Dockerfile compiles the standalone server to machine code (`bun compile`). Anything the server imports by a computed path has to be an entry point there, or it runs from disk under the interpreter.
- Railway service config is `.railway/railway.ts`, planned on PRs and applied on merge (`.github/workflows/railway-config.yml`). Variables are `managed`: add a new env var there or apply deletes it. Don't set `builder`.
- `testing` never runs; PR previews copy it, each with its own database (`simondev-pr-<N>`, a copy of `seed`, refreshed weekly from production without its private rows, on the server in the `previews` environment) and a `bundle-analyzer` service.
- Env vars are validated by Zod in `app/lib/env/`, one module per consumer, so a cached function's key holds only the variables its imports read. A new one also needs an `ARG` in the `Dockerfile` and an entry in `ci.yml`'s build `env`, since builds need every variable. `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` is a pinned Docker build arg.
- `browserslist` is Baseline widely available; write no fallbacks for older browsers. Next silently falls back to its defaults on a bad query, so check the built CSS after changing it.

## Gotchas

- **Static shells:** a stale shell on a partially prerendered page breaks the next Server Action (logs "Unexpected end of JSON input"). Keep cached data that revalidates out of the shell by chaining it on `io()`, as `/` does.
- **Durable cache keys:** a cached function keeps its key across deploys only if Turbopack sees every env var its imports read. Read env vars by literal name (`process.env["NAME"]`), never dynamically, and keep cached functions out of modules that import `next/og`. Never set `NEXT_DEPLOYMENT_ID`: it resets every key on each deploy. CI's `.github/scripts/cache-env.ts` fails when a remote-cached module's env reads change; commit the allowlist it prints if intended.
- **The Postgres driver** stays out of the bundle: it reads `process.env` whole, which would cost every cached function that queries its durable key. `app/lib/postgres.ts` is loaded by Bun, by path, and imports only modules that import nothing of the app's; use `query` and `batch` from `app/lib/database.ts`, and `channel` from `app/lib/channel.ts`.
- **`"use cache: remote"`** (`cache-handler/`, Postgres-backed, shared by replicas and deploys) is for what costs slow queries or Last.fm calls to remake and revalidates after 5 minutes or more, not per-replica state.
- **Client bundles:** `serverOnlyPackages` in `next.config.ts` (zod, jose, emojibase-data) fail the build if a client imports them. Validate on the server; add new heavy server-only deps there.
- **Singletons:** `instrumentation.ts` and each route handler are separate module graphs. Share process-wide state through `getGlobal` (`app/lib/global.ts`), not a module-level `let`.
- **Replicas:** several run at once. Work that must happen once takes a lock row in `locks`, or claims a unique key in the work's own transaction, as migrations do. Cross-replica state lives in Postgres; tell the others of a change through a `channel` rather than have them poll.
- **Logging** goes through `log` (`app/lib/log.ts`).
- **Clock reads:** a client component that reads the clock needs a `<Suspense>` above it for prerendering (see `RelativeTime`). On a page that regenerates, also chain its data on `io()`, as `/simon-bot` does: the compiled server lacks Next's clock guard (it logs `Failed to install` at startup), so the time freezes into the HTML, with no error in the build or at runtime.
- **Preferences:** variant and theme are cookies applied by a `<head>` script. Never read them with `cookies()` in the layout: every page would lose its static shell.
- **simon-bot privacy:** `/simon-bot` and listening commentary may show only the `self`, `style` and `interests` memory notes; `context` and `people/*` stay private.
- **Listening data** reads the scrobble mirror (`app/lib/scrobbles.ts`), never Last.fm, except for sync and album covers. Stockholm calendar rules live in `app/lib/dates.ts`, and in SQL in `app/lib/listeningQuery.ts`: change both.

## Conventions

- **Comments:** none by default. Keep one only to explain _why_ (a workaround, a constraint, a deliberate deviation), in one short line.
- **Lint:** fix the diagnostic, don't suppress it. The codebase has no lint-disabling comments; if no honest fix exists, raise it.
- **Conditional entries:** build an object or array that gains entries on a condition imperatively (`push` or assign under an `if`). Don't spread a ternary or `&&` (`...(x ? [y] : [])`, `...(x && { y })`). A ternary between two values, or a filtering `flatMap`, is fine.
- **Local state** is a `useReducer` with named states and actions. Adjusting state to changed props by dispatching during render (React's "storing information from previous renders") is intended; don't replace it with `useEffect` or `useMemo`.
- **Private fields:** `#field`, not TypeScript `private`.
- **Routes:** route-specific components live in `{route}/components/`, not `app/components/`.
- **Server actions** live in `app/actions/` and return `{ status: "ok", data }` or `{ status: "error", error }`. Next runs a tab's actions one at a time, so slow writes use a route handler instead.
- **Server-only modules** import `"server-only"` first.
- **`"use cache"`:** call exactly one `cacheLife()` per invocation, longer on success and `"seconds"` on error, returning an error status rather than throwing (a throw inside a nested cache fails the prerender).
- **Promise props:** components take `Promise<T>` and unwrap with `use()`, under a `<Suspense>` at the call site. Lists and tables export a `*Skeleton` built on their own markup for the fallback.
- **Metadata:** subpages set only `title`. `global-error.tsx` sets its full title. 404s use `not-found.tsx`, never `global-not-found.tsx` (a separate root layout that breaks `<Link>`s out).
- **Tooltips:** `TooltipButton` or `TooltipText` from `app/components/Tooltip.tsx`, never `title`.
- **Zod v4:** `.parse()` for untyped data, `.decode()` for typed input. Parse date strings with `z.string().pipe(z.coerce.date())`, not `.transform()`.
- **Style variants:** three looks (panes, ledger, manual) over one markup. In `app/global.css`, only the `:root[data-variant="…"]` blocks name a variant; everything else reads custom properties. A variant that must differ gets a new property, not a scoped selector. Variants may add decoration but never words or controls the others lack. Check chat changes in all three.
- **Share cards:** `opengraph-image.tsx` draws with `shareCard()` (`app/lib/shareCard.tsx`). Satori lays out only flexbox (every element with several children needs `display: "flex"`) and reads no oklch or woff2: hex palette, TTF fonts in `app/assets/og/`.
- **Chat markdown** (`ChatMarkdown.tsx`): Discord is the reference, not CommonMark or simple-markdown. Images render as alt text, never `<img>`.

## Testing

Co-located `*.test.ts(x)` on happy-dom.

- Check `mocks/` before writing a stub: Postgres (`mocks/postgres.ts`, PGlite: `mockDatabase()`, `MIGRATIONS`, `selectRows`), MSW (`mocks/node.ts`), cookies (`mockCookieJar()` in `mocks/headers.ts`), router (`mocks/router.tsx`), env, gateway and fixtures. A helper for one module's internals belongs in that module's test.
- Mock with `vi.mock(import("module"), …)`, never a string, and import mocked functions at the top level, never with `await import()`.
- Lifecycle is global: `bunfig.toml` and `bun.setup.ts` reset mocks, envs, globals, DOM and storage and spy every `log` level for each test. Don't repeat it; set mock defaults in the factory or a `beforeEach` (file scope is gone by the second test), and undo other state in `afterEach`.
- Render components that `use()` a promise in `await act(async () => render(…))`.
- Hoist setup repeated three times into a hook or helper.
- Assert outside MSW handlers: record the request and assert after the call.
- One test per branch, not per input. Assert the specific error or arguments.
- Integration tests assert the wiring and composed outcome; a collaborator's branches belong in its own unit test.

## Maintaining this file

Every line here is loaded into every session. Add only what an agent can't learn from the code, its comments, lint or tests; prefer a one-line _why_ comment at the code site for anything local to one module. Update this file when a rule here changes, and remove what has gone stale.

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
