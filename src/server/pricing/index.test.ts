import { describe, expect, it } from "vitest";

import type { PricingModifier, UsageRecord } from "@/lib/contracts";

import { RATE_CARD_VERSION, priceUsage } from "./index";
import { RATE_CARD } from "./rate-card";

type Overrides = {
  model?: string | null;
  reported?: number | null;
  modifiers?: readonly PricingModifier[];
  tokens?: Partial<UsageRecord["tokens"]>;
};

function record(o: Overrides = {}): UsageRecord {
  return {
    eventKey: "k",
    eventTime: new Date("2026-12-15T00:00:00Z"),
    sessionHash: null,
    model: o.model === undefined ? "claude-opus-5-5" : o.model,
    tokens: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      cacheWrite5m: 0,
      cacheWrite1h: 0,
      ...o.tokens,
    },
    reportedCostMicrodollars: o.reported ?? null,
    pricingModifiers: o.modifiers ?? [],
  };
}

const UNPRICED = { microdollars: null, origin: null, priceVersion: null };
const priced = (microdollars: number) => ({
  microdollars,
  origin: "rate-card",
  priceVersion: RATE_CARD_VERSION,
});

describe("reported cost", () => {
  it("wins over the rate card", () => {
    const cost = priceUsage(record({ reported: 12345, tokens: { input: 1000 } }));
    expect(cost).toEqual({ microdollars: 12345, origin: "reported", priceVersion: null });
  });

  it("wins when it is 0, and for an unknown model", () => {
    expect(priceUsage(record({ reported: 0, tokens: { input: 1000 } })).microdollars).toBe(0);
    expect(priceUsage(record({ reported: 7, model: "nope" })).origin).toBe("reported");
  });

  it.each([-1, 1.5, Number.NaN, Number.MAX_SAFE_INTEGER + 1])(
    "is ignored when invalid (%s), so the rate card applies",
    (reported) => {
      const cost = priceUsage(record({ reported, tokens: { input: 1000 } }));
      expect(cost).toEqual(priced(4000));
    },
  );

  it("wins over modifiers", () => {
    expect(priceUsage(record({ reported: 5, modifiers: ["batch"] })).origin).toBe("reported");
  });
});

describe("rate card, claude-opus-5-5 ($4 in, $20 out, $0.20 read, $5 w5m, $8 w1h)", () => {
  it("prices each token type", () => {
    expect(priceUsage(record({ tokens: { input: 1000 } }))).toEqual(priced(4000));
    expect(priceUsage(record({ tokens: { output: 1000 } }))).toEqual(priced(20000));
    expect(priceUsage(record({ tokens: { cacheRead: 1000 } }))).toEqual(priced(200));
    expect(
      priceUsage(record({ tokens: { cacheWrite: 1000, cacheWrite5m: 1000, cacheWrite1h: 0 } })),
    ).toEqual(priced(5000));
    expect(
      priceUsage(record({ tokens: { cacheWrite: 1000, cacheWrite5m: 0, cacheWrite1h: 1000 } })),
    ).toEqual(priced(8000));
  });

  it("prices a mixed request", () => {
    const cost = priceUsage(
      record({
        tokens: {
          input: 1234,
          output: 567,
          cacheRead: 89012,
          cacheWrite: 1000,
          cacheWrite5m: 300,
          cacheWrite1h: 700,
        },
      }),
    );
    // 41_178_400_000 / 1_000_000 = 41178.4
    expect(cost).toEqual(priced(41178));
  });

  it("prices an empty request at 0, not unpriced", () => {
    expect(priceUsage(record())).toEqual(priced(0));
  });
});

describe("rounding", () => {
  it("rounds half up once over the sum", () => {
    // sonnet-5-5 cache read is 100_000 per MTok: 5 tokens = 0.5, 4 tokens = 0.4
    expect(priceUsage(record({ model: "claude-sonnet-5-5", tokens: { cacheRead: 5 } }))).toEqual(
      priced(1),
    );
    expect(priceUsage(record({ model: "claude-sonnet-5-5", tokens: { cacheRead: 4 } }))).toEqual(
      priced(0),
    );
    // 4 + 4 tokens: each part rounds to 0 alone, together 0.8 rounds to 1
    const both = record({ model: "claude-sonnet-5-5", tokens: { cacheRead: 4, input: 0 } });
    both.tokens.cacheRead = 8;
    expect(priceUsage(both)).toEqual(priced(1));
  });
});

describe("model ids", () => {
  it("resolves a dated id to the listed undated model", () => {
    const dated = priceUsage(record({ model: "claude-haiku-4-5-20251001", tokens: { input: 1000 } }));
    expect(dated).toEqual(priced(1000));
  });

  it("does not match by prefix", () => {
    expect(priceUsage(record({ model: "claude-opus-5-5-20991231", tokens: { input: 1 } }))).toEqual(
      UNPRICED,
    );
    expect(priceUsage(record({ model: "claude-opus-5-6", tokens: { input: 1 } }))).toEqual(UNPRICED);
    expect(priceUsage(record({ model: "claude-opus", tokens: { input: 1 } }))).toEqual(UNPRICED);
  });

  it("does not resolve inherited object keys", () => {
    expect(priceUsage(record({ model: "constructor" }))).toEqual(UNPRICED);
    expect(priceUsage(record({ model: "__proto__" }))).toEqual(UNPRICED);
  });

  it("has a rate for every card entry", () => {
    for (const { rates, longPrompt } of Object.values(RATE_CARD)) {
      for (const r of [rates, longPrompt?.rates ?? rates]) {
        expect(Object.values(r).every((n) => Number.isSafeInteger(n) && n > 0)).toBe(true);
      }
    }
  });
});

describe("long prompts (claude-haiku-5-5, threshold 100_000 prompt tokens)", () => {
  it("uses base rates at the threshold", () => {
    const cost = priceUsage(record({ model: "claude-haiku-5-5", tokens: { input: 100_000 } }));
    expect(cost).toEqual(priced(10_000));
  });

  it("uses the higher rates above it, counting cache tokens", () => {
    // 100_001 * 500_000 / 1e6 = 50_000.5 -> 50_001
    expect(
      priceUsage(record({ model: "claude-haiku-5-5", tokens: { input: 100_001 } })),
    ).toEqual(priced(50_001));
    expect(
      priceUsage(record({ model: "claude-haiku-5-5", tokens: { input: 1, cacheRead: 100_000 } })),
    ).toEqual(priced(5_001)); // 5_000_500_000 / 1e6 = 5000.5, rounded half up
    expect(priceUsage(record({ model: "claude-haiku-5-5", tokens: { output: 1000 } }))).toEqual(
      priced(500),
    );
  });
});

describe("unpriced", () => {
  it("unknown or null model", () => {
    expect(priceUsage(record({ model: "claude-unknown-9", tokens: { input: 5 } }))).toEqual(UNPRICED);
    expect(priceUsage(record({ model: null, tokens: { input: 5 } }))).toEqual(UNPRICED);
  });

  it.each(["batch", "priority", "fast", "web-search", "unknown"] as const)(
    "modifier %s",
    (modifier) => {
      expect(priceUsage(record({ modifiers: [modifier], tokens: { input: 5 } }))).toEqual(UNPRICED);
    },
  );

  it("ambiguous cache write duration", () => {
    const tokens = { cacheWrite: 10, cacheWrite5m: null, cacheWrite1h: null };
    expect(priceUsage(record({ tokens }))).toEqual(UNPRICED);
    expect(priceUsage(record({ tokens: { cacheWrite: 10, cacheWrite5m: 10, cacheWrite1h: null } }))).toEqual(
      UNPRICED,
    );
  });

  it("inconsistent cache write durations", () => {
    expect(
      priceUsage(record({ tokens: { cacheWrite: 10, cacheWrite5m: 4, cacheWrite1h: 4 } })),
    ).toEqual(UNPRICED);
  });

  it("invalid counts", () => {
    expect(priceUsage(record({ tokens: { input: -1 } }))).toEqual(UNPRICED);
    expect(priceUsage(record({ tokens: { input: 1.5 } }))).toEqual(UNPRICED);
    expect(priceUsage(record({ tokens: { input: Number.NaN } }))).toEqual(UNPRICED);
  });

  it("a result beyond the safe-integer range", () => {
    const tokens = { output: Number.MAX_SAFE_INTEGER };
    expect(priceUsage(record({ tokens }))).toEqual(UNPRICED);
  });
});

describe("zero cache writes with unknown duration", () => {
  it("are still priced", () => {
    const tokens = { input: 1000, cacheWrite: 0, cacheWrite5m: null, cacheWrite1h: null };
    expect(priceUsage(record({ tokens }))).toEqual(priced(4000));
  });
});

describe("large counts", () => {
  it("keep exact precision near the safe-integer limit", () => {
    // haiku-4-5 input is $1 per MTok, so the cost in microdollars equals the token count
    const input = Number.MAX_SAFE_INTEGER;
    const cost = priceUsage(record({ model: "claude-haiku-4-5", tokens: { input } }));
    expect(cost).toEqual(priced(input));
  });

  it("sums large mixed counts without float drift", () => {
    const cost = priceUsage(
      record({
        model: "claude-haiku-4-5",
        tokens: { input: 9_007_199_254_740_000, output: 1, cacheRead: 10 },
      }),
    );
    // output 1 * 5e6 + cacheRead 10 * 1e5 = 6e6 -> exactly 6 on top of the input cost
    expect(cost).toEqual(priced(9_007_199_254_740_006));
  });
});
