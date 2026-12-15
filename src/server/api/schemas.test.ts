import { describe, expect, it } from "vitest";

import { limitSchema, rangeSchema } from "@/server/api/schemas";

describe("rangeSchema", () => {
  it("accepts an ordered UTC range", () => {
    expect(rangeSchema.safeParse({ from: "2026-01-01T00:00:00Z", to: "2026-01-02T00:00:00Z" }).success).toBe(true);
  });

  it("rejects reversed, offset, and over-long ranges", () => {
    expect(rangeSchema.safeParse({ from: "2026-01-02T00:00:00Z", to: "2026-01-01T00:00:00Z" }).success).toBe(false);
    expect(rangeSchema.safeParse({ from: "2026-01-01T00:00:00+02:00", to: "2026-01-02T00:00:00Z" }).success).toBe(false);
    expect(rangeSchema.safeParse({ from: "2024-01-01T00:00:00Z", to: "2026-01-01T00:00:00Z" }).success).toBe(false);
  });
});

describe("limitSchema", () => {
  it("defaults and caps", () => {
    expect(limitSchema.parse(undefined)).toBe(50);
    expect(limitSchema.safeParse("501").success).toBe(false);
    expect(limitSchema.parse("10")).toBe(10);
  });
});
