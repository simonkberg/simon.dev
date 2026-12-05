import { format, inspect, styleText } from "node:util";

export const levels = ["error", "warn", "info", "debug"] as const;

export type Level = (typeof levels)[number];
type Fields = Record<string, unknown>;
type LogFn = (
  ...args: [message: string] | [fields: Fields, message: string]
) => void;
export type Logger = Record<Level, LogFn>;

type Options = { level: Level; pretty: boolean; write: (line: string) => void };

const colors = {
  error: "red",
  warn: "yellow",
  info: "green",
  debug: "blue",
} as const;

// Date.now() fails a prerender, and Next logs its warnings from one.
const now = () => Math.round(performance.timeOrigin + performance.now());

function serializeError(err: Error): Fields {
  const fields: Fields = {
    type: err.constructor.name,
    message: err.message,
    stack: err.stack,
  };
  Object.assign(fields, err);
  if (err.cause !== undefined) fields["cause"] = err.cause;
  if (err instanceof AggregateError) fields["errors"] = err.errors;
  return fields;
}

function replacer() {
  // Only an ancestor makes a cycle: a value seen in another branch is just shared.
  const ancestors: Array<{ value: object; holder: object }> = [];
  return function (this: unknown, _key: string, value: unknown) {
    if (typeof value === "bigint") return value.toString();
    if (typeof value !== "object" || value === null) return value;
    while (ancestors.length > 0 && ancestors.at(-1)?.holder !== this) {
      ancestors.pop();
    }
    if (ancestors.some((ancestor) => ancestor.value === value)) {
      return "[Circular]";
    }
    const holder = value instanceof Error ? serializeError(value) : value;
    ancestors.push({ value, holder });
    return holder;
  };
}

function prettyLine(
  level: Level,
  time: number,
  fields: Fields,
  msg: string,
): string {
  const clock = new Date(time).toISOString().slice(11, 23);
  const label = styleText(colors[level], level.toUpperCase());
  const line = `[${clock}] ${label}: ${msg}`;
  return Object.keys(fields).length === 0
    ? line
    : `${line} ${inspect(fields, { colors: process.stdout.hasColors?.() ?? false, depth: 4, breakLength: Infinity })}`;
}

function jsonLine(level: Level, time: number, fields: Fields, msg: string) {
  try {
    // Assigned again after the fields, so a field can't take a reserved key's place.
    const entry = Object.assign({ level, time }, fields, { level, time, msg });
    return JSON.stringify(entry, replacer());
  } catch (error) {
    // A throwing getter or toJSON must not fail the caller, which may be Next's console.
    return JSON.stringify({ level, time, msg, logError: String(error) });
  }
}

export function createLogger({ level, pretty, write }: Options): Logger {
  const threshold = levels.indexOf(level);
  const logger = {} as Logger;
  for (const [index, name] of levels.entries()) {
    logger[name] = (...args) => {
      if (index > threshold) return;
      const [fields, msg] = args.length === 1 ? [{}, args[0]] : args;
      const time = now();
      write(
        pretty
          ? prettyLine(name, time, fields, msg)
          : jsonLine(name, time, fields, msg),
      );
    };
  }
  return logger;
}

export function levelFrom(
  configured: string | undefined,
  isDev: boolean,
): Level {
  return (
    levels.find((name) => name === configured) ?? (isDev ? "debug" : "info")
  );
}

const isDev = process.env.NODE_ENV === "development";

/** One JSON line per entry, so Railway indexes it. */
export const log = createLogger({
  level: levelFrom(process.env["LOG_LEVEL"], isDev),
  pretty: isDev,
  write: (line) => process.stdout.write(`${line}\n`),
});

const consoleLevels = [
  ["error", "error"],
  ["warn", "warn"],
  ["info", "info"],
  ["log", "info"],
  ["debug", "debug"],
] as const satisfies ReadonlyArray<readonly [keyof Console, Level]>;

function formatArgs(args: unknown[]): string {
  const [first, ...rest] = args;
  return args.length === 0 ? "" : format(first, ...rest).trim();
}

/** Next.js and dependencies print through `console`; Railway only indexes JSON lines. */
export function bridgeConsole(target: Console = console, logger: Logger = log) {
  for (const [method, level] of consoleLevels) {
    target[method] = (...args: unknown[]) => {
      const err = args.find((arg): arg is Error => arg instanceof Error);
      if (!err) {
        logger[level](formatArgs(args));
        return;
      }
      const messages = args.map((arg) =>
        arg instanceof Error ? arg.message : arg,
      );
      // A message in the template slot must not be parsed for % directives
      const template =
        args[0] instanceof Error ? ["%s", ...messages] : messages;
      logger[level]({ err }, formatArgs(template));
    };
  }
}
