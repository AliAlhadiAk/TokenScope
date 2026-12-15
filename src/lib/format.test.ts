import { describe, expect, it } from "vitest";

import { formatCount, formatMicrodollars } from "@/lib/format";

describe("formatMicrodollars", () => {
  it("shows null as unpriced", () => {
    expect(formatMicrodollars(null)).toBe("unpriced");
  });

  it("shows zero as a priced zero", () => {
    expect(formatMicrodollars(0)).toBe("~$0.00");
  });

  it("keeps sub-cent amounts visible", () => {
    expect(formatMicrodollars(1_234)).toBe("~$0.001234");
    expect(formatMicrodollars(1)).toBe("~$0.000001");
  });

  it("rejects negative, fractional, and unsafe amounts", () => {
    expect(() => formatMicrodollars(-1)).toThrow(RangeError);
    expect(() => formatMicrodollars(1.5)).toThrow(RangeError);
    expect(() => formatMicrodollars(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(() => formatMicrodollars(Number.NaN)).toThrow(RangeError);
  });

  it("formats dollars with two decimals", () => {
    expect(formatMicrodollars(12_340_000)).toBe("~$12.34");
  });
});

describe("formatCount", () => {
  it("groups digits", () => {
    expect(formatCount(1234567)).toBe("1,234,567");
  });
});
