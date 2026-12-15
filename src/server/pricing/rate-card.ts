import "server-only";

// Source: https://platform.claude.com/docs/en/about-claude/pricing (model table)
// Model ids: https://platform.claude.com/docs/en/about-claude/models/overview and
// https://platform.claude.com/docs/en/about-claude/models/model-ids-and-versions
// Read on 2026-12-15 (RATE_CARD_VERSION). Edited by hand, never fetched at runtime.
// Only ids printed on those pages are listed. Models whose exact id is not printed
// there (Fable 5/5.1, Mythos, Opus 4.5 and older, Sonnet 4.5 and older) are left out
// on purpose, so they stay unpriced instead of guessing an id.

export const RATE_CARD_VERSION = "2026-12-15";

/** Microdollars per million tokens, so $0.30 is the integer 300_000. */
export type ModelRates = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
};

export type ModelPricing = {
  rates: ModelRates;
  /** Prompts above the threshold (input + cache read + cache write) use `rates` of the higher tier. */
  longPrompt?: { aboveTokens: number; rates: ModelRates };
};

const usd = (dollars: number): number => Math.round(dollars * 1_000_000);

const rates = (
  input: number,
  cacheWrite5m: number,
  cacheWrite1h: number,
  cacheRead: number,
  output: number,
): ModelRates => ({
  input: usd(input),
  cacheWrite5m: usd(cacheWrite5m),
  cacheWrite1h: usd(cacheWrite1h),
  cacheRead: usd(cacheRead),
  output: usd(output),
});

const OPUS_5_FAMILY = rates(5, 6.25, 10, 0.5, 25);

// Cache-read rates follow the pricing page footnotes: 0.025x input for claude-fable-5-2,
// 0.05x input for claude-opus-5-5 and claude-sonnet-5-5, and 0.10x input for claude-sonnet-5.
// Models without a printed API id are left out on purpose, so they stay unpriced.
export const RATE_CARD: Readonly<Record<string, ModelPricing>> = {
  "claude-fable-5-2": { rates: rates(8, 10, 16, 0.2, 40) },
  "claude-opus-5-5": { rates: rates(4, 5, 8, 0.2, 20) },
  "claude-opus-5": { rates: OPUS_5_FAMILY },
  "claude-opus-4-8": { rates: OPUS_5_FAMILY },
  "claude-opus-4-7": { rates: OPUS_5_FAMILY },
  "claude-opus-4-6": { rates: OPUS_5_FAMILY },
  "claude-sonnet-5-5": { rates: rates(2, 2.5, 4, 0.1, 10) },
  "claude-sonnet-5": { rates: rates(2, 2.5, 4, 0.2, 10) },
  "claude-sonnet-4-6": { rates: rates(3, 3.75, 6, 0.3, 15) },
  "claude-haiku-4-5": { rates: rates(1, 1.25, 2, 0.1, 5) },
  "claude-haiku-5-5": {
    rates: rates(0.1, 0.125, 0.2, 0.01, 0.5),
    longPrompt: { aboveTokens: 100_000, rates: rates(0.5, 0.625, 1, 0.05, 2.5) },
  },
};

/** Dated snapshot ids that the docs print as the same model as a listed id. */
export const DATED_MODEL_IDS: Readonly<Record<string, string>> = {
  "claude-haiku-4-5-20251001": "claude-haiku-4-5",
};
