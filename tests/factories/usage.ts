import type { TokenCounts, UsageRecord, UsageRow } from "@/lib/contracts";

const BASE_TIME = "2026-01-15T12:00:00.000Z";

export function makeTokens(overrides: Partial<TokenCounts> = {}): TokenCounts {
  return {
    input: 100,
    output: 50,
    cacheRead: 0,
    cacheWrite: 0,
    cacheWrite5m: null,
    cacheWrite1h: null,
    ...overrides,
  };
}

export function makeUsageRecord(overrides: Partial<UsageRecord> = {}): UsageRecord {
  return {
    eventKey: "synthetic-event-key-1",
    eventTime: new Date(BASE_TIME),
    sessionHash: "synthetic-session-hash-1",
    model: "claude-test-model",
    tokens: makeTokens(),
    reportedCostMicrodollars: null,
    pricingModifiers: [],
    ...overrides,
  };
}

export function makeUsageRow(overrides: Partial<UsageRow> = {}): UsageRow {
  return {
    source: "demo",
    eventKey: "synthetic-event-key-1",
    eventTime: new Date(BASE_TIME),
    sessionHash: "synthetic-session-hash-1",
    model: "claude-test-model",
    tokens: makeTokens(),
    cost: { microdollars: null, origin: null, priceVersion: null },
    ...overrides,
  };
}
