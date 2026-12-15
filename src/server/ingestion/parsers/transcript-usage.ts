import "server-only";
import { z } from "zod";

import type { PricingModifier, TokenCounts } from "@/lib/contracts";

const MICRODOLLARS_PER_DOLLAR = 1_000_000;

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

// Field names follow the usage object of the Claude Messages API, which transcripts embed.
const tokensSchema = z.object({
  input_tokens: count,
  output_tokens: count,
  cache_read_input_tokens: count.nullish(),
  cache_creation_input_tokens: count.nullish(),
  cache_creation: z
    .object({ ephemeral_5m_input_tokens: count, ephemeral_1h_input_tokens: count })
    .nullish(),
});

const modifiersSchema = z.object({
  service_tier: z.unknown().optional(),
  speed: z.unknown().optional(),
  server_tool_use: z.object({ web_search_requests: z.unknown().optional() }).nullish().catch(null),
});

/**
 * Reads token counts from a usage object.
 * @param usage The `message.usage` value of a transcript line.
 * @returns Counts, or null when a required count is missing or not a non-negative safe integer.
 */
export function readTokens(usage: unknown): TokenCounts | null {
  const parsed = tokensSchema.safeParse(usage);
  if (!parsed.success) return null;
  const { data } = parsed;
  const split = data.cache_creation ?? null;
  const cacheWrite =
    data.cache_creation_input_tokens ??
    (split ? split.ephemeral_5m_input_tokens + split.ephemeral_1h_input_tokens : 0);
  if (!Number.isSafeInteger(cacheWrite)) return null;
  return {
    input: data.input_tokens,
    output: data.output_tokens,
    cacheRead: data.cache_read_input_tokens ?? 0,
    cacheWrite,
    cacheWrite5m: split ? split.ephemeral_5m_input_tokens : null,
    cacheWrite1h: split ? split.ephemeral_1h_input_tokens : null,
  };
}

function tierModifier(tier: unknown): PricingModifier | null {
  if (tier === undefined || tier === null || tier === "standard") return null;
  if (tier === "priority" || tier === "batch") return tier;
  return "unknown";
}

/**
 * Lists what would change the standard price of a request.
 * @param usage The `message.usage` value of a transcript line.
 * @returns Modifiers; an unrecognized tier or speed becomes `unknown`, so the row stays unpriced.
 */
export function readModifiers(usage: unknown): PricingModifier[] {
  const parsed = modifiersSchema.safeParse(usage);
  if (!parsed.success) return ["unknown"];
  const { service_tier: tier, speed, server_tool_use: tools } = parsed.data;
  const modifiers: PricingModifier[] = [];
  const fromTier = tierModifier(tier);
  if (fromTier) modifiers.push(fromTier);
  if (speed === "fast") modifiers.push("fast");
  else if (speed !== undefined && speed !== null && speed !== "standard") modifiers.push("unknown");
  const searches = tools?.web_search_requests;
  if (typeof searches === "number" && searches > 0) modifiers.push("web-search");
  return [...new Set(modifiers)];
}

/**
 * Converts a reported dollar cost to integer microdollars at the parsing boundary.
 * @param value The record's `costUSD`, if any.
 * @returns Microdollars, or null when absent, negative, or not finite.
 */
export function readReportedCost(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  const microdollars = Math.round(value * MICRODOLLARS_PER_DOLLAR);
  return Number.isSafeInteger(microdollars) ? microdollars : null;
}
