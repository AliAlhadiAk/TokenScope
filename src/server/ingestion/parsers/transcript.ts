import "server-only";
import { z } from "zod";

import type { UsageRecord } from "@/lib/contracts";
import { hashId } from "@/server/identity";

import { readModifiers, readReportedCost, readTokens } from "./transcript-usage";

export const SKIP_REASONS = ["invalid-json", "not-usage", "no-identity", "bad-timestamp", "bad-tokens", "too-long"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

export type ParsedLine = { kind: "usage"; record: UsageRecord } | { kind: "skipped"; reason: SkipReason };

/** Longer lines are skipped; the collector also never holds more than this in memory for one line. */
export const MAX_LINE_BYTES = 16 * 1024 * 1024;

const MAX_FUTURE_MS = 86_400_000;
const MAX_ID_LENGTH = 512;
const MAX_MODEL_LENGTH = 256;
// Claude Code writes this model name on assistant lines it made up itself (for example API errors); no request was sent.
const SYNTHETIC_MODEL = "<synthetic>";

const identifier = z.string().min(1).max(MAX_ID_LENGTH);

// Only the envelope fields TokenScope reads. Everything else on the line, including content, is never looked at.
const usageLineSchema = z.object({
  type: z.unknown().optional(),
  requestId: z.unknown().optional(),
  sessionId: z.unknown().optional(),
  timestamp: z.unknown().optional(),
  costUSD: z.unknown().optional(),
  message: z.object({
    id: z.unknown().optional(),
    model: z.unknown().optional(),
    usage: z.record(z.string(), z.unknown()),
  }),
});

type UsageLine = z.infer<typeof usageLineSchema>;

const timestampSchema = z.iso.datetime({ offset: true });

function skipped(reason: SkipReason): ParsedLine {
  return { kind: "skipped", reason };
}

function parseJson(line: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(line) as unknown };
  } catch {
    return { ok: false };
  }
}

function eventKeyOf(line: UsageLine): string | null {
  const requestId = identifier.safeParse(line.requestId);
  if (requestId.success) return hashId("request", requestId.data);
  const messageId = identifier.safeParse(line.message.id);
  if (messageId.success) return hashId("message", messageId.data);
  return null;
}

function eventTimeOf(value: unknown, now: Date): Date | null {
  const parsed = timestampSchema.safeParse(value);
  if (!parsed.success) return null;
  const time = new Date(parsed.data);
  if (Number.isNaN(time.getTime()) || time.getTime() > now.getTime() + MAX_FUTURE_MS) return null;
  return time;
}

function modelOf(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_MODEL_LENGTH ? value : null;
}

function sessionHashOf(value: unknown): string | null {
  const parsed = identifier.safeParse(value);
  return parsed.success ? hashId("session", parsed.data) : null;
}

function isUsageLine(line: UsageLine): boolean {
  if (line.type !== undefined && line.type !== "assistant") return false;
  return line.message.model !== SYNTHETIC_MODEL;
}

/**
 * Parses one line of a Claude Code session transcript into a usage record.
 * Only allowlisted fields are copied into a new object; prompts, content, paths and names are never read.
 * The event key hashes the request id, or the message id when there is none. The session is not part of it,
 * because a resumed or copied session repeats requests under another session id.
 * @param line One line without its newline.
 * @param now Records dated more than a day after this are skipped as `bad-timestamp`.
 * @returns The record, or the reason the line was skipped. Never throws.
 */
export function parseTranscriptLine(line: string, now: Date): ParsedLine {
  if (Buffer.byteLength(line, "utf8") > MAX_LINE_BYTES) return skipped("too-long");
  const json = parseJson(line);
  if (!json.ok) return skipped("invalid-json");
  const shape = usageLineSchema.safeParse(json.value);
  if (!shape.success || !isUsageLine(shape.data)) return skipped("not-usage");
  const usageLine = shape.data;

  const eventKey = eventKeyOf(usageLine);
  if (eventKey === null) return skipped("no-identity");
  const eventTime = eventTimeOf(usageLine.timestamp, now);
  if (eventTime === null) return skipped("bad-timestamp");
  const tokens = readTokens(usageLine.message.usage);
  if (tokens === null) return skipped("bad-tokens");

  return {
    kind: "usage",
    record: {
      eventKey,
      eventTime,
      sessionHash: sessionHashOf(usageLine.sessionId),
      model: modelOf(usageLine.message.model),
      tokens,
      reportedCostMicrodollars: readReportedCost(usageLine.costUSD),
      pricingModifiers: readModifiers(usageLine.message.usage),
    },
  };
}
