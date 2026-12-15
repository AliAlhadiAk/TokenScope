import type { Source } from "@/lib/contracts";

const HINTS: Record<Source, string> = {
  "claude-local": "Turn on the local collector (see docs/ENVIRONMENT.md), then wait one scan, about five seconds.",
  live: "Point Claude Code's OTLP export at POST /v1/logs on this app, then use Claude Code once.",
  history: "Import a JSONL file from the Import page once it is available.",
  demo: "Run `pnpm demo:seed` to generate 60 days of synthetic demo rows.",
};

export function emptyHint(source: Source): string {
  return `No requests for ${source} in this range. ${HINTS[source]}`;
}
