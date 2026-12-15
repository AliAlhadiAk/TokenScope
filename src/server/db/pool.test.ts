import { describe, expect, it, vi } from "vitest";

import { createPool, parseSafeNumber } from "@/server/db/pool";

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

describe("createPool", () => {
  it("logs only a short code and does not throw when the pool emits an error", async () => {
    const pool = createPool("postgresql://user:secret@127.0.0.1:1/db");
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const error = Object.assign(new Error("connect failed for postgresql://user:secret@host"), { code: "ECONNRESET" });

    expect(() => pool.emit("error", error)).not.toThrow();

    const logged = String(spy.mock.calls[0]?.[0]);
    expect(logged).toContain("ECONNRESET");
    expect(logged).not.toContain("secret");
    spy.mockRestore();
    await pool.end();
  });
});
