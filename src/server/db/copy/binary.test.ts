import { describe, expect, it } from "vitest";

import {
  encodeHeader,
  encodeInt8,
  encodeText,
  encodeTimestamptz,
  encodeTrailer,
  encodeTuple,
} from "./binary";

const hex = (value: Buffer | null): string | null => (value === null ? null : value.toString("hex"));

describe("binary COPY encoder", () => {
  it("writes the signature, flags and extension length", () => {
    expect(encodeHeader().toString("hex")).toBe("5047434f50590aff0d0a00" + "00000000" + "00000000");
  });

  it("writes -1 as the trailer", () => {
    expect(hex(encodeTrailer())).toBe("ffff");
  });

  it("encodes NULL as no bytes for every type", () => {
    expect([encodeText(null), encodeInt8(null), encodeTimestamptz(null)]).toEqual([null, null, null]);
  });

  it("encodes text as UTF-8, including non-ASCII and empty text", () => {
    expect(hex(encodeText("ab"))).toBe("6162");
    expect(hex(encodeText("é€😀"))).toBe("c3a9" + "e282ac" + "f09f9880");
    expect(hex(encodeText(""))).toBe("");
  });

  it("encodes int8 as big-endian two's complement", () => {
    expect(hex(encodeInt8(0))).toBe("0000000000000000");
    expect(hex(encodeInt8(258))).toBe("0000000000000102");
    expect(hex(encodeInt8(-1))).toBe("ffffffffffffffff");
    expect(hex(encodeInt8(-256))).toBe("ffffffffffffff00");
    expect(hex(encodeInt8(Number.MAX_SAFE_INTEGER))).toBe("001fffffffffffff");
    expect(hex(encodeInt8(9_223_372_036_854_775_807n))).toBe("7fffffffffffffff");
    expect(hex(encodeInt8(-9_223_372_036_854_775_808n))).toBe("8000000000000000");
  });

  it("rejects an int8 that is unsafe or too large", () => {
    expect(() => encodeInt8(1.5)).toThrow(RangeError);
    expect(() => encodeInt8(Number.MAX_SAFE_INTEGER + 1)).toThrow(RangeError);
    expect(() => encodeInt8(2n ** 63n)).toThrow(RangeError);
  });

  it("encodes timestamptz as microseconds since 2000-01-01", () => {
    expect(hex(encodeTimestamptz(new Date("2000-01-01T00:00:00.000Z")))).toBe("0000000000000000");
    expect(hex(encodeTimestamptz(new Date("2000-01-01T00:00:00.001Z")))).toBe("00000000000003e8");
    expect(hex(encodeTimestamptz(new Date("2026-01-15T12:00:00.000Z")))).toBe("0002eb6abb9b5000");
  });

  it("encodes a date before 2000 as a negative value", () => {
    expect(hex(encodeTimestamptz(new Date("1999-12-31T23:59:59.999Z")))).toBe("fffffffffffffc18");
    expect(hex(encodeTimestamptz(new Date("1970-01-01T00:00:00.000Z")))).toBe("fffca2fec4c82000");
  });

  it("rejects an invalid date", () => {
    expect(() => encodeTimestamptz(new Date("not a date"))).toThrow(RangeError);
  });

  it("frames a tuple with field count, lengths and -1 for NULL", () => {
    const tuple = encodeTuple([encodeText("a"), null, encodeInt8(1)]);

    expect(tuple.toString("hex")).toBe("0003" + "00000001" + "61" + "ffffffff" + "00000008" + "0000000000000001");
  });
});
