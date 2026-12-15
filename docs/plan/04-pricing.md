# 04 Pricing

Skill: `update-rate-card`.

## Goal

One pure function turns a usage record into a cost, or into "unpriced" when the price is not certain.

## Contracts

```ts
// src/server/pricing/index.ts
export function priceUsage(record: UsageRecord): Cost;
export const RATE_CARD_VERSION: string;   // the date the prices were read, e.g. "2026-12-15"

// src/server/pricing/rate-card.ts
type ModelRates = {
  // microdollars per million tokens, so $0.30 is the integer 300_000
  input: number; output: number; cacheRead: number; cacheWrite5m: number; cacheWrite1h: number;
};
```

Order: a reported cost wins. Otherwise the rate card applies when the model is known, there are no pricing modifiers, and every nonzero token type has a certain rate. Otherwise the cost is unpriced.

## Tasks

1. Read prices from Anthropic's official pricing page, and record the URL and date in a comment beside the card. Never use remembered prices.
2. List models by exact id. A dated id (`<model>-YYYYMMDD`) resolves to its undated entry only when both are listed as the same model. No prefix matching, since a new model would inherit an old price.
3. Multiply in `BigInt`, sum, then divide by one million once, rounding half up. Rounding each token type separately would drift.
4. Unpriced cases: `cacheWrite > 0` with both durations unknown, or durations that do not add up to the total. If the page lists a higher price for long prompts on a model, implement the threshold or leave those requests unpriced. Never charge them at the base price.

## Tests

- A reported cost wins, including a reported `0`.
- One request per token type, and one mixed request, against hand-computed amounts.
- Unpriced: unknown model, `null` model, each modifier, ambiguous and inconsistent cache writes.
- Zero cache writes with unknown duration are still priced.
- Counts near the safe-integer limit do not lose precision.

## Done when

- Every entry in the card was compared with the official page, and the builder's report lists them.
- No code path returns `0` for an unknown price.

## Out of scope

Repricing stored rows, subscription plans, and non-Anthropic models.
