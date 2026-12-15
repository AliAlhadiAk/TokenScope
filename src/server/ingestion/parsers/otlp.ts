import "server-only";
import { z } from "zod";

import type { PricingModifier, TokenCounts, UsageRecord } from "@/lib/contracts";
import { hashId } from "@/server/identity";

import { pickAttributes, toCount, toNonNegative } from "./otlp-attributes";
import type { Attributes } from "./otlp-attributes";
import { readReportedCost } from "./transcript-usage";

export const OTLP_SKIP_REASONS = ["malformed", "not-usage", "no-identity", "bad-timestamp", "bad-tokens"] as const;
export type OtlpSkipReason = (typeof OTLP_SKIP_REASONS)[number];
export type SkipCounts = Record<OtlpSkipReason, number>;

const API_REQUEST_EVENTS = new Set(["api_request", "claude_code.api_request"]);
const MAX_ID_LENGTH = 512;
const MAX_MODEL_LENGTH = 256;
const MAX_FUTURE_MS = 86_400_000;
const NANOS_PER_MS = 1_000_000n;

const logsSchema = z.object({ resourceLogs: z.array(z.unknown()) });
const resourceSchema = z.object({ scopeLogs: z.array(z.unknown()) });
const scopeSchema = z.object({ logRecords: z.array(z.unknown()) });
const recordSchema = z.object({
  attributes: z.unknown().optional(),
  timeUnixNano: z.unknown().optional(),
  body: z.object({ stringValue: z.unknown().optional() }).nullish().catch(null),
});
const timestampSchema = z.iso.datetime({ offset: true });

function emptyCounts(): SkipCounts {
  return { malformed: 0, "not-usage": 0, "no-identity": 0, "bad-timestamp": 0, "bad-tokens": 0 };
}

function text(value: string | number | undefined): string | null {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_ID_LENGTH ? value : null;
}

function eventKeyOf(attributes: Attributes): string | null {
  const requestId = text(attributes.request_id);
  if (requestId) return hashId("request", requestId);
  const sessionId = text(attributes["session.id"]);
  const sequence = toCount(attributes["event.sequence"]);
  const timestamp = text(attributes["event.timestamp"]);
  if (!sessionId || sequence === null || !timestamp) return null;
  return hashId("event", sessionId, String(sequence), timestamp);
}

function eventTimeOf(attributes: Attributes, timeUnixNano: unknown, now: Date): Date | null {
  let time: Date | null = null;
  const iso = timestampSchema.safeParse(attributes["event.timestamp"]);
  if (iso.success) time = new Date(iso.data);
  else if (typeof timeUnixNano === "string" && /^\d{1,20}$/.test(timeUnixNano)) {
    time = new Date(Number(BigInt(timeUnixNano) / NANOS_PER_MS));
  }
  if (!time || Number.isNaN(time.getTime()) || time.getTime() > now.getTime() + MAX_FUTURE_MS) return null;
  return time;
}

function tokensOf(attributes: Attributes): TokenCounts | null {
  const input = toCount(attributes.input_tokens);
  const output = toCount(attributes.output_tokens);
  const cacheRead = toCount(attributes.cache_read_tokens ?? 0);
  const written = toCount(attributes.cache_creation_5m_tokens ?? 0);
  const writtenLong = toCount(attributes.cache_creation_1h_tokens ?? 0);
  const total = attributes.cache_creation_tokens === undefined ? null : toCount(attributes.cache_creation_tokens);
  if (input === null || output === null || cacheRead === null || written === null || writtenLong === null) return null;
  if (attributes.cache_creation_tokens !== undefined && total === null) return null;
  const cacheWrite = total ?? written + writtenLong;
  // The client reports 0 and 0 when the API gave no split, so a split that does not add up is unknown.
  const splitKnown = written + writtenLong === cacheWrite;
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    cacheWrite5m: splitKnown ? written : null,
    cacheWrite1h: splitKnown ? writtenLong : null,
  };
}

function reportedCostOf(attributes: Attributes): number | null {
  const micros = toNonNegative(attributes.cost_usd_micros);
  if (micros !== null) {
    const rounded = Math.round(micros);
    return Number.isSafeInteger(rounded) ? rounded : null;
  }
  const dollars = toNonNegative(attributes.cost_usd);
  return dollars === null ? null : readReportedCost(dollars);
}

function modifiersOf(speed: string | number | undefined): PricingModifier[] {
  if (speed === undefined || speed === "normal") return [];
  return speed === "fast" ? ["fast"] : ["unknown"];
}

function isApiRequest(attributes: Attributes, body: unknown): boolean {
  const name = attributes["event.name"];
  if (typeof name === "string") return API_REQUEST_EVENTS.has(name);
  return typeof body === "string" && API_REQUEST_EVENTS.has(body);
}

type Outcome = { record: UsageRecord } | { skip: OtlpSkipReason };

function parseLogRecord(raw: unknown, now: Date): Outcome {
  const parsed = recordSchema.safeParse(raw);
  if (!parsed.success) return { skip: "malformed" };
  const attributes = pickAttributes(parsed.data.attributes);
  if (!isApiRequest(attributes, parsed.data.body?.stringValue)) return { skip: "not-usage" };
  const eventKey = eventKeyOf(attributes);
  if (!eventKey) return { skip: "no-identity" };
  const eventTime = eventTimeOf(attributes, parsed.data.timeUnixNano, now);
  if (!eventTime) return { skip: "bad-timestamp" };
  const tokens = tokensOf(attributes);
  if (!tokens) return { skip: "bad-tokens" };
  const sessionId = text(attributes["session.id"]);
  const model = attributes.model;
  return {
    record: {
      eventKey,
      eventTime,
      sessionHash: sessionId ? hashId("session", sessionId) : null,
      model: typeof model === "string" && model.length > 0 && model.length <= MAX_MODEL_LENGTH ? model : null,
      tokens,
      reportedCostMicrodollars: reportedCostOf(attributes),
      pricingModifiers: modifiersOf(attributes.speed),
    },
  };
}

function* logRecordsOf(body: unknown, skipped: SkipCounts): Generator<unknown> {
  const logs = logsSchema.safeParse(body);
  if (!logs.success) {
    skipped.malformed += 1;
    return;
  }
  for (const resource of logs.data.resourceLogs) {
    const parsedResource = resourceSchema.safeParse(resource);
    if (!parsedResource.success) {
      skipped.malformed += 1;
      continue;
    }
    for (const scope of parsedResource.data.scopeLogs) {
      const parsedScope = scopeSchema.safeParse(scope);
      if (!parsedScope.success) {
        skipped.malformed += 1;
        continue;
      }
      yield* parsedScope.data.logRecords;
    }
  }
}

/**
 * Extracts usage from an OTLP/JSON logs export, reading only `api_request` events and allowlisted attributes.
 * @param body The parsed JSON body. Any shape is accepted; what is not usable is counted, never thrown.
 * @param now Reference time; events more than a day ahead are skipped.
 * @returns The usage records and why other records were skipped.
 */
export function parseOtlpLogs(body: unknown, now: Date): { records: UsageRecord[]; skipped: SkipCounts } {
  const skipped = emptyCounts();
  const records: UsageRecord[] = [];
  for (const raw of logRecordsOf(body, skipped)) {
    const outcome = parseLogRecord(raw, now);
    if ("record" in outcome) records.push(outcome.record);
    else skipped[outcome.skip] += 1;
  }
  return { records, skipped };
}

