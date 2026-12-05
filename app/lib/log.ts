import { getGlobal } from "@/lib/global";

export const levels = ["error", "warn", "info", "debug"] as const;

type Level = (typeof levels)[number];
type LogFn = (...args: [objOrMsg: unknown, msg?: string]) => void;
type Logger = Record<Level, LogFn>;

// pino reads process.env dynamically, giving cached functions a per-deploy key: only logger.ts imports it.
const current = () => getGlobal<{ logger?: Logger }>("logger", () => ({}));

export function setLogger(logger: Logger): void {
  current().logger = logger;
}

function forward(level: Level): LogFn {
  return (...args) => {
    const { logger } = current();
    // Before instrumentation starts pino (builds, tests) plain output reads better.
    if (logger) logger[level](...args);
    else console[level](...args);
  };
}

export const log: Logger = {
  error: forward("error"),
  warn: forward("warn"),
  info: forward("info"),
  debug: forward("debug"),
};
