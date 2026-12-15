import { describe, expect, it } from "vitest";

import { coverageText, parseDashboardParams, viewHref } from "@/components/dashboard/view";

const NOW = new Date("2026-03-10T12:34:56.789Z");

describe("parseDashboardParams", () => {
  it("falls back to claude-local and 7 days without an error", () => {
    for (const params of [{}, { source: "all", range: "forever" }, { source: ["live", "demo"], range: ["7d"] }]) {
      const view = parseDashboardParams(params, NOW);
      expect(view.source).toBe("claude-local");
      expect(view.range).toBe("7d");
      expect(view.to.toISOString()).toBe("2026-03-10T12:34:00.000Z");
      expect(view.from.toISOString()).toBe("2026-03-03T12:34:00.000Z");
    }
  });

  it("reads a valid source and preset", () => {
    expect(parseDashboardParams({ source: "demo", range: "30d" }, NOW)).toMatchObject({ source: "demo", range: "30d" });
  });

  it("accepts a valid custom range", () => {
    const view = parseDashboardParams({ source: "live", from: "2026-01-01T00:00:00Z", to: "2026-01-03T00:00:00Z" }, NOW);
    expect(view.range).toBe("custom");
    expect(view.to.toISOString()).toBe("2026-01-03T00:00:00.000Z");
  });

  it("reads whole UTC days from the form, end day inclusive", () => {
    const view = parseDashboardParams({ source: "demo", fromDay: "2026-01-01", toDay: "2026-01-02" }, NOW);
    expect(view.range).toBe("custom");
    expect(view.from.toISOString()).toBe("2026-01-01T00:00:00.000Z");
    expect(view.to.toISOString()).toBe("2026-01-03T00:00:00.000Z");
  });

  it("rejects inverted, offset, oversized and half-given custom ranges", () => {
    const bad = [
      { from: "2026-01-03T00:00:00Z", to: "2026-01-01T00:00:00Z" },
      { from: "2026-01-01T00:00:00+02:00", to: "2026-01-03T00:00:00Z" },
      { from: "2024-01-01T00:00:00Z", to: "2026-01-03T00:00:00Z" },
      { from: "2026-01-01T00:00:00Z" },
      { from: "nonsense", to: "2026-01-03T00:00:00Z" },
    ];
    for (const params of bad) expect(parseDashboardParams(params, NOW).range).toBe("7d");
  });
});

describe("viewHref", () => {
  it("keeps the range when the source changes", () => {
    const view = parseDashboardParams({ source: "demo", range: "30d" }, NOW);
    expect(viewHref(view, { source: "live" })).toBe("/?source=live&range=30d");
  });

  it("keeps a custom range when the source changes", () => {
    const view = parseDashboardParams({ from: "2026-01-01T00:00:00Z", to: "2026-01-03T00:00:00Z" }, NOW);
    expect(viewHref(view, { source: "history" })).toBe(
      "/?source=history&from=2026-01-01T00%3A00%3A00.000Z&to=2026-01-03T00%3A00%3A00.000Z",
    );
  });

  it("a preset replaces a custom range", () => {
    const view = parseDashboardParams({ from: "2026-01-01T00:00:00Z", to: "2026-01-03T00:00:00Z" }, NOW);
    expect(viewHref(view, { range: "24h" })).toBe("/?source=claude-local&range=24h");
  });
});

describe("coverageText", () => {
  it("states priced of total", () => {
    expect(coverageText(412, 18)).toBe("412 of 430 priced");
  });
});
