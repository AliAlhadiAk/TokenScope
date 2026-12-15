import { describe, expect, it } from "vitest";

import { assertBindAllowed } from "@/server/security/bind-guard";

const NONE = { publishedLoopback: false, gateway: false };

describe("assertBindAllowed", () => {
  it.each(["127.0.0.1", "localhost", "::1"])("allows loopback %s", (hostname) => {
    expect(() => assertBindAllowed({ hostname, ...NONE })).not.toThrow();
  });

  it.each(["0.0.0.0", "::", "192.168.1.20", undefined])("refuses %s without a signal", (hostname) => {
    expect(() => assertBindAllowed({ hostname, ...NONE })).toThrow(/Refusing to start/);
  });

  it("allows 0.0.0.0 with either signal", () => {
    expect(() => assertBindAllowed({ hostname: "0.0.0.0", publishedLoopback: true, gateway: false })).not.toThrow();
    expect(() => assertBindAllowed({ hostname: "0.0.0.0", publishedLoopback: false, gateway: true })).not.toThrow();
  });

  it("does not print the address", () => {
    expect(() => assertBindAllowed({ hostname: "192.168.1.20", ...NONE })).not.toThrow(/192\.168/);
  });
});
