// Builds synthetic transcript lines for tests and scripts/verify-ingestion.ts. Never real data.
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const TRANSCRIPT_FIXTURES = dirname(fileURLToPath(import.meta.url));
/** Two synthetic project folders holding seven requests, every skip reason, and a growing snapshot. */
export const PROJECTS_FIXTURE = join(TRANSCRIPT_FIXTURES, "projects");
/** One line with a marker in every field TokenScope must not store. */
export const PRIVACY_FIXTURE = join(TRANSCRIPT_FIXTURES, "privacy");
export const PRIVACY_MARKER = "SYNTHETIC-SECRET";

export type SyntheticUsage = {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
  cache_creation?: { ephemeral_5m_input_tokens: number; ephemeral_1h_input_tokens: number };
  service_tier?: string;
  speed?: string;
  server_tool_use?: { web_search_requests: number };
};

export type SyntheticLine = {
  requestId?: string;
  messageId?: string;
  sessionId?: string;
  timestamp?: string;
  model?: string;
  usage?: SyntheticUsage;
  costUSD?: number;
};

/** One assistant line in the transcript shape, with defaults for every field it does not name. */
export function assistantLine(line: SyntheticLine = {}): string {
  const message: Record<string, unknown> = {
    role: "assistant",
    model: line.model ?? "claude-sonnet-4-6",
    content: [{ type: "text", text: "synthetic answer" }],
    usage: { input_tokens: 100, output_tokens: 10, ...line.usage },
  };
  if (line.messageId !== undefined) message.id = line.messageId;
  const record: Record<string, unknown> = {
    type: "assistant",
    sessionId: line.sessionId ?? "syn-session-generated",
    timestamp: line.timestamp ?? "2026-01-15T12:00:00.000Z",
    message,
  };
  if (line.requestId !== undefined) record.requestId = line.requestId;
  if (line.costUSD !== undefined) record.costUSD = line.costUSD;
  return JSON.stringify(record);
}

/** Lines joined with newlines, ending in one, as Claude Code appends them. */
export function jsonl(lines: readonly string[]): string {
  return lines.map((line) => `${line}\n`).join("");
}
