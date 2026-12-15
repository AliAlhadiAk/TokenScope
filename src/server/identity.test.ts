import { describe, expect, it } from "vitest";

import { hashId } from "@/server/identity";

describe("hashId", () => {
  it("is stable across calls", () => {
    expect(hashId("request", "a")).toBe(hashId("request", "a"));
    expect(hashId("request", "a")).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs per kind", () => {
    expect(hashId("request", "a")).not.toBe(hashId("session", "a"));
  });

  it("keeps part boundaries unambiguous", () => {
    expect(hashId("event", "a", "bc")).not.toBe(hashId("event", "ab", "c"));
  });
});
