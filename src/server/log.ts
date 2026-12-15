import "server-only";

import type { Source } from "@/lib/contracts";

/**
 * Closed key set: a path, body, or identifier does not typecheck.
 * `reason` and `errorCode` must be short stable codes, never paths or messages.
 */
export type LogFields = {
  source?: Source;
  errorCode?: string;
  reason?: string;
  count?: number;
  rows?: number;
  durationMs?: number;
  ok?: boolean;
};

type Level = "info" | "warn" | "error";

function write(level: Level, event: string, fields: LogFields = {}): void {
  const line = JSON.stringify({ level, event, time: new Date().toISOString(), ...fields });
  if (level === "info") console.log(line);
  else console.error(line);
}

export const log = {
  info: (event: string, fields?: LogFields): void => write("info", event, fields),
  warn: (event: string, fields?: LogFields): void => write("warn", event, fields),
  error: (event: string, fields?: LogFields): void => write("error", event, fields),
};
