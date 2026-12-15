import { describe, expect, it } from "vitest";

import { exportOf, otherEvent, requestEvent, SYNTHETIC_ACCOUNT, SYNTHETIC_EMAIL, SYNTHETIC_PROMPT } from "@/../fixtures/otlp/exports";
import { parseOtlpLogs } from "@/server/ingestion/parsers/otlp";

const NOW = new Date("2026-02-01T00:00:00.000Z");

function parseOne(options: Parameters<typeof requestEvent>[0] = {}) {
  return parseOtlpLogs(exportOf(requestEvent(options)), NOW);
}

describe("parseOtlpLogs", () => {
  it("reads a request event with a reported cost", () => {
    const { records, skipped } = parseOne();
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      model: "claude-sonnet-4-5",
      tokens: { input: 1200, output: 300, cacheRead: 5000, cacheWrite: 800, cacheWrite5m: 800, cacheWrite1h: 0 },
      reportedCostMicrodollars: 12_300,
      pricingModifiers: [],
    });
    expect(records[0]?.eventTime.toISOString()).toBe("2026-01-15T12:00:00.000Z");
    expect(Object.values(skipped).every((n) => n === 0)).toBe(true);
  });

  it("leaves cost null when absent, negative or not finite", () => {
    expect(parseOne({ costUsd: null }).records[0]?.reportedCostMicrodollars).toBeNull();
    expect(parseOne({ costUsd: -1 }).records[0]?.reportedCostMicrodollars).toBeNull();
    expect(parseOne({ costUsd: Number.POSITIVE_INFINITY }).records[0]?.reportedCostMicrodollars).toBeNull();
  });

  it("accepts 64-bit integers as strings and rejects ones that are unsafe", () => {
    expect(parseOne({ input: "9007199254740991" }).records[0]?.tokens.input).toBe(Number.MAX_SAFE_INTEGER);
    const unsafe = parseOne({ input: "9007199254740993" });
    expect(unsafe.records).toHaveLength(0);
    expect(unsafe.skipped["bad-tokens"]).toBe(1);
    expect(parseOne({ output: "-5" }).skipped["bad-tokens"]).toBe(1);
  });

  it("treats an unreported cache split as unknown", () => {
    const tokens = parseOne({ cacheCreation: "800", cache5m: "0", cache1h: "0" }).records[0]?.tokens;
    expect(tokens).toMatchObject({ cacheWrite: 800, cacheWrite5m: null, cacheWrite1h: null });
  });

  it("marks fast mode and unknown speeds", () => {
    expect(parseOne({ speed: "fast" }).records[0]?.pricingModifiers).toEqual(["fast"]);
    expect(parseOne({ speed: "normal" }).records[0]?.pricingModifiers).toEqual([]);
    expect(parseOne({ speed: "turbo" }).records[0]?.pricingModifiers).toEqual(["unknown"]);
  });

  it("uses the request id, else session, sequence and timestamp, else skips", () => {
    const byRequest = parseOne().records[0]?.eventKey;
    expect(parseOne({ sequence: 99 }).records[0]?.eventKey).toBe(byRequest);
    const noRequest = parseOne({ requestId: null }).records[0]?.eventKey;
    expect(noRequest).toBeDefined();
    expect(noRequest).not.toBe(byRequest);
    expect(parseOne({ requestId: null, sequence: 8 }).records[0]?.eventKey).not.toBe(noRequest);
    const missing = parseOne({ requestId: null, sequence: null });
    expect(missing.records).toHaveLength(0);
    expect(missing.skipped["no-identity"]).toBe(1);
  });

  it("skips other events and counts malformed nesting without throwing", () => {
    const mixed = parseOtlpLogs(exportOf(otherEvent(), requestEvent(), { attributes: "nope" }), NOW);
    expect(mixed.records).toHaveLength(1);
    expect(mixed.skipped["not-usage"]).toBe(2);
    for (const body of [null, 5, "x", [], {}, { resourceLogs: [1] }, { resourceLogs: [{ scopeLogs: [null] }] }]) {
      const result = parseOtlpLogs(body, NOW);
      expect(result.records).toHaveLength(0);
      expect(result.skipped.malformed).toBeGreaterThan(0);
    }
  });

  it("skips bad and far-future timestamps", () => {
    expect(parseOne({ timestamp: "yesterday" }).records[0]?.eventTime.toISOString()).toBe("2026-01-15T12:00:00.000Z");
    expect(parseOne({ timestamp: "2027-01-01T00:00:00Z" }).skipped["bad-timestamp"]).toBe(1);
  });

  it("never carries email, account or prompt attributes into a record", () => {
    const json = JSON.stringify(parseOne().records);
    for (const secret of [SYNTHETIC_EMAIL, SYNTHETIC_ACCOUNT, SYNTHETIC_PROMPT, "synthetic-session-1", "req_synthetic_0001"]) {
      expect(json).not.toContain(secret);
    }
  });
});
