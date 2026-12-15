import "server-only";
import type { Cost, UsageRecord } from "@/lib/contracts";

import {
  DATED_MODEL_IDS,
  RATE_CARD,
  RATE_CARD_VERSION,
  type ModelRates,
} from "./rate-card";

export { RATE_CARD_VERSION };

const TOKENS_PER_MTOK = 1_000_000n;
const HALF_MTOK = 500_000n;

const UNPRICED: Cost = { microdollars: null, origin: null, priceVersion: null };

const isCount = (n: number): boolean => Number.isSafeInteger(n) && n >= 0;

function resolveModel(model: string | null): (typeof RATE_CARD)[string] | undefined {
  if (model === null) return undefined;
  const id = Object.hasOwn(DATED_MODEL_IDS, model) ? DATED_MODEL_IDS[model] : model;
  return id !== undefined && Object.hasOwn(RATE_CARD, id) ? RATE_CARD[id] : undefined;
}

function rateCardMicrodollars(
  rates: ModelRates,
  t: { input: number; output: number; cacheRead: number; w5m: number; w1h: number },
): bigint {
  const numerator =
    BigInt(t.input) * BigInt(rates.input) +
    BigInt(t.output) * BigInt(rates.output) +
    BigInt(t.cacheRead) * BigInt(rates.cacheRead) +
    BigInt(t.w5m) * BigInt(rates.cacheWrite5m) +
    BigInt(t.w1h) * BigInt(rates.cacheWrite1h);
  // One division for the whole request, rounding half up, so types do not drift apart.
  return (numerator + HALF_MTOK) / TOKENS_PER_MTOK;
}

/**
 * Turns a usage record into a cost, or into "unpriced" when the price is not certain.
 * A reported cost wins. Otherwise the dated rate card applies only to a listed model with
 * no pricing modifiers and an unambiguous cache-write split.
 *
 * @param record Parsed usage record.
 * @returns The cost, with `microdollars: null` when it cannot be priced for certain.
 */
export function priceUsage(record: UsageRecord): Cost {
  const reported = record.reportedCostMicrodollars;
  // An invalid reported cost (negative, fractional, NaN, unsafe) is no usable reported cost, so fall through.
  if (reported !== null && isCount(reported)) {
    return { microdollars: reported, origin: "reported", priceVersion: null };
  }
  if (record.pricingModifiers.length > 0) return UNPRICED;

  const pricing = resolveModel(record.model);
  if (pricing === undefined) return UNPRICED;

  const { input, output, cacheRead, cacheWrite, cacheWrite5m, cacheWrite1h } = record.tokens;
  if (![input, output, cacheRead, cacheWrite].every(isCount)) return UNPRICED;

  let w5m = 0;
  let w1h = 0;
  if (cacheWrite > 0) {
    if (cacheWrite5m === null || cacheWrite1h === null) return UNPRICED;
    if (!isCount(cacheWrite5m) || !isCount(cacheWrite1h)) return UNPRICED;
    if (cacheWrite5m + cacheWrite1h !== cacheWrite) return UNPRICED;
    w5m = cacheWrite5m;
    w1h = cacheWrite1h;
  }

  const promptTokens = BigInt(input) + BigInt(cacheRead) + BigInt(cacheWrite);
  const { longPrompt } = pricing;
  const rates =
    longPrompt !== undefined && promptTokens > BigInt(longPrompt.aboveTokens)
      ? longPrompt.rates
      : pricing.rates;

  const microdollars = rateCardMicrodollars(rates, { input, output, cacheRead, w5m, w1h });
  if (microdollars > BigInt(Number.MAX_SAFE_INTEGER)) return UNPRICED;
  return { microdollars: Number(microdollars), origin: "rate-card", priceVersion: RATE_CARD_VERSION };
}
