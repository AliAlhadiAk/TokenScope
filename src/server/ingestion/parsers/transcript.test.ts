import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { hashId } from "@/server/identity";
import { MAX_LINE_BYTES, parseTranscriptLine } from "@/server/ingestion/parsers/transcript";
import type { ParsedLine, SkipReason } from "@/server/ingestion/parsers/transcript";

import { PRIVACY_FIXTURE, PRIVACY_MARKER, PROJECTS_FIXTURE, assistantLine } from "@/../fixtures/transcripts/lines";

const NOW = new Date("2026-02-01T00:00:00.000Z");

function usage(parsed: ParsedLine) {
  if (parsed.kind !== "usage") throw new Error(`expected usage, got ${parsed.reason}`);
  return parsed.record;
}

function reason(line: string): SkipReason | null {
  const parsed = parseTranscriptLine(line, NOW);
  return parsed.kind === "skipped" ? parsed.reason : null;
}

describe("parseTranscriptLine", () => {
  it("reads tokens, model, time and the cache-write split from an assistant line", () => {
    const line = assistantLine({
      requestId: "req_syn_a",
      model: "claude-sonnet-4-6",
      timestamp: "2026-01-15T10:00:00.000Z",
      usage: {
        input_tokens: 100,
        output_tokens: 90,
        cache_read_input_tokens: 1000,
        cache_creation_input_tokens: 200,
        cache_creation: { ephemeral_5m_input_tokens: 150, ephemeral_1h_input_tokens: 50 },
      },
    });

    const record = usage(parseTranscriptLine(line, NOW));

    expect(record).toEqual({
      eventKey: hashId("request", "req_syn_a"),
      eventTime: new Date("2026-01-15T10:00:00.000Z"),
      sessionHash: hashId("session", "syn-session-generated"),
      model: "claude-sonnet-4-6",
      tokens: { input: 100, output: 90, cacheRead: 1000, cacheWrite: 200, cacheWrite5m: 150, cacheWrite1h: 50 },
      reportedCostMicrodollars: null,
      pricingModifiers: [],
    });
  });

  it("leaves the cache-write split unknown when the record does not give it", () => {
    const line = assistantLine({ requestId: "r", usage: { cache_creation_input_tokens: 300 } });

    const { tokens } = usage(parseTranscriptLine(line, NOW));

    expect(tokens).toMatchObject({ cacheWrite: 300, cacheWrite5m: null, cacheWrite1h: null });
  });

  it("sums the split when only the split is given", () => {
    const line = assistantLine({
      requestId: "r",
      usage: { cache_creation: { ephemeral_5m_input_tokens: 3, ephemeral_1h_input_tokens: 4 } },
    });

    expect(usage(parseTranscriptLine(line, NOW)).tokens.cacheWrite).toBe(7);
  });

  it("falls back to the message id when there is no request id", () => {
    const record = usage(parseTranscriptLine(assistantLine({ messageId: "msg_syn_b" }), NOW));

    expect(record.eventKey).toBe(hashId("message", "msg_syn_b"));
  });

  it("prefers the request id over the message id", () => {
    const record = usage(parseTranscriptLine(assistantLine({ requestId: "req_c", messageId: "msg_c" }), NOW));

    expect(record.eventKey).toBe(hashId("request", "req_c"));
  });

  it("keeps the event key when the same request appears under another session", () => {
    const first = usage(parseTranscriptLine(assistantLine({ requestId: "req_d", sessionId: "s1" }), NOW));
    const second = usage(parseTranscriptLine(assistantLine({ requestId: "req_d", sessionId: "s2" }), NOW));

    expect(first.eventKey).toBe(second.eventKey);
    expect(first.sessionHash).not.toBe(second.sessionHash);
  });

  it("converts a reported dollar cost to integer microdollars", () => {
    const record = usage(parseTranscriptLine(assistantLine({ requestId: "r", costUSD: 0.0123 }), NOW));

    expect(record.reportedCostMicrodollars).toBe(12_300);
  });

  it.each([
    [{ service_tier: "priority" }, ["priority"]],
    [{ service_tier: "batch" }, ["batch"]],
    [{ service_tier: "something-new" }, ["unknown"]],
    [{ speed: "fast" }, ["fast"]],
    [{ server_tool_use: { web_search_requests: 2 } }, ["web-search"]],
    [{ service_tier: "standard", server_tool_use: { web_search_requests: 0 } }, []],
  ])("lists pricing modifiers for %j", (extra, expected) => {
    const record = usage(parseTranscriptLine(assistantLine({ requestId: "r", usage: extra }), NOW));

    expect(record.pricingModifiers).toEqual(expected);
  });

  it.each<[string, string, SkipReason]>([
    ["malformed JSON", '{"type":"assistant",', "invalid-json"],
    ["a JSON array", "[1,2]", "not-usage"],
    ["a user line", JSON.stringify({ type: "user", message: { role: "user", content: "x" } }), "not-usage"],
    ["a summary line", JSON.stringify({ type: "summary", summary: "x" }), "not-usage"],
    ["a line made up by the client", assistantLine({ requestId: "r", model: "<synthetic>" }), "not-usage"],
    ["a line with no ids", assistantLine(), "no-identity"],
    ["an empty request id and no message id", assistantLine({ requestId: "" }), "no-identity"],
    ["an unparseable time", assistantLine({ requestId: "r", timestamp: "yesterday" }), "bad-timestamp"],
    ["a time more than a day ahead", assistantLine({ requestId: "r", timestamp: "2026-02-02T00:00:01.000Z" }), "bad-timestamp"],
    ["negative tokens", assistantLine({ requestId: "r", usage: { input_tokens: -1 } }), "bad-tokens"],
    ["fractional tokens", assistantLine({ requestId: "r", usage: { output_tokens: 1.5 } }), "bad-tokens"],
    ["tokens as strings", assistantLine({ requestId: "r", usage: { input_tokens: "5" as unknown as number } }), "bad-tokens"],
  ])("skips %s", (_name, line, expected) => {
    expect(reason(line)).toBe(expected);
  });

  it("accepts a time less than a day ahead", () => {
    expect(reason(assistantLine({ requestId: "r", timestamp: "2026-02-01T23:59:59.000Z" }))).toBeNull();
  });

  it("skips a line over the limit as too long", () => {
    const line = `{"pad":"${"x".repeat(MAX_LINE_BYTES)}"}`;

    expect(reason(line)).toBe("too-long");
  });

  it("parses every fixture line to the expected kind", () => {
    const text = readFileSync(join(PROJECTS_FIXTURE, "-synthetic-alpha", "0001-session.jsonl"), "utf8");
    const lines = text.split("\n").filter((line) => line !== "");

    const kinds = lines.map((line) => {
      const parsed = parseTranscriptLine(line, NOW);
      return parsed.kind === "usage" ? "usage" : parsed.reason;
    });

    expect(kinds).toEqual([
      "not-usage", "usage", "usage", "usage", "usage", "usage", "not-usage", "usage", "usage",
      "invalid-json", "no-identity", "bad-timestamp", "bad-tokens", "not-usage",
    ]);
  });

  it("keeps nothing from the fields outside the allowlist", () => {
    const line = readFileSync(join(PRIVACY_FIXTURE, "-home-synthetic-user-secret-project", "0003-session.jsonl"), "utf8").trim();

    const record = usage(parseTranscriptLine(line, NOW));

    expect(JSON.stringify(record)).not.toContain(PRIVACY_MARKER);
    expect(JSON.stringify(record)).not.toContain("synthetic-user");
    expect(Object.keys(record).sort()).toEqual(
      ["eventKey", "eventTime", "model", "pricingModifiers", "reportedCostMicrodollars", "sessionHash", "tokens"],
    );
  });
});
