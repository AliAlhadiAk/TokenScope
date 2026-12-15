import { describe, expect, it } from "vitest";

import { RATE_CARD_VERSION } from "@/server/pricing";
import { toUsageRow } from "@/server/ingestion/to-usage-row";

import { makeTokens, makeUsageRecord } from "@/../tests/factories/usage";

describe("toUsageRow", () => {
  it("labels the row with the given source and prices it from the rate card", () => {
    const record = makeUsageRecord({ model: "claude-sonnet-4-6", tokens: makeTokens({ input: 1_000_000, output: 0 }) });

    const row = toUsageRow(record, "claude-local");

    expect(row.source).toBe("claude-local");
    expect(row.cost).toEqual({ microdollars: 3_000_000, origin: "rate-card", priceVersion: RATE_CARD_VERSION });
  });

  it("keeps a reported cost", () => {
    const row = toUsageRow(makeUsageRecord({ reportedCostMicrodollars: 42 }), "history");

    expect(row.cost).toEqual({ microdollars: 42, origin: "reported", priceVersion: null });
  });

  it("leaves an unknown model unpriced", () => {
    const row = toUsageRow(makeUsageRecord({ model: "claude-unknown-synthetic" }), "live");

    expect(row.cost.microdollars).toBeNull();
  });

  it("carries only the row fields, not the pricing inputs", () => {
    const row = toUsageRow(makeUsageRecord({ pricingModifiers: ["batch"] }), "demo");

    expect(Object.keys(row).sort()).toEqual(["cost", "eventKey", "eventTime", "model", "sessionHash", "source", "tokens"]);
    expect(row.cost.microdollars).toBeNull();
  });
});
