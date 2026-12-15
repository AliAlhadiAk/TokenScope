import { describe, expect, it } from "vitest";

import { parseSafeNumber } from "@/server/db/pool";

describe("parseSafeNumber", () => {
  it("parses integers and decimals", () => {
    expect(parseSafeNumber("1234567")).toBe(1234567);
    expect(parseSafeNumber("-12.5")).toBe(-12.5);
  });

  it("accepts the largest safe integer", () => {
    expect(parseSafeNumber(String(Number.MAX_SAFE_INTEGER))).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("throws above the safe-integer range instead of rounding", () => {
    expect(() => parseSafeNumber("9007199254740993")).toThrow(/safe integer/);
    expect(() => parseSafeNumber("-9007199254740993")).toThrow(/safe integer/);
  });

  it("throws on values that are not numbers", () => {
    expect(() => parseSafeNumber("NaN")).toThrow();
  });
});
