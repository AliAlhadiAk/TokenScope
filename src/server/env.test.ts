import { describe, expect, it } from "vitest";

import { getEnv, getNetworkEnv } from "@/server/env";

const VALID_URL = "postgres://127.0.0.1:55432/db";
const SECRET_MARKER = "marker-value-1234";

function parseFailure(source: Record<string, string | undefined>): string {
  try {
    getEnv(source);
  } catch (error) {
    return error instanceof Error ? error.message : "";
  }
  return "";
}

describe("getEnv", () => {
  it("defaults to loopback with the collector off", () => {
    const env = getEnv({ DATABASE_URL: VALID_URL });

    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.LocalUsage__Enabled).toBe(false);
    expect(env.TOKENSCOPE_GATEWAY).toBe(false);
    expect(env.TOKENSCOPE_ALLOWED_HOSTS).toEqual(["localhost", "127.0.0.1", "[::1]"]);
  });

  it("names a missing variable", () => {
    expect(parseFailure({})).toContain("DATABASE_URL");
  });

  it("names a malformed variable without printing its value", () => {
    const message = parseFailure({ DATABASE_URL: `mysql://${SECRET_MARKER}` });

    expect(message).toContain("DATABASE_URL");
    expect(message).not.toContain(SECRET_MARKER);
  });

  it("rejects an out-of-range port", () => {
    expect(parseFailure({ DATABASE_URL: VALID_URL, PORT: "70000" })).toContain("PORT");
  });

  it("parses the collector flag and host list", () => {
    const env = getEnv({
      DATABASE_URL: VALID_URL,
      LocalUsage__Enabled: "true",
      TOKENSCOPE_ALLOWED_HOSTS: "a.example, b.example",
    });

    expect(env.LocalUsage__Enabled).toBe(true);
    expect(env.TOKENSCOPE_ALLOWED_HOSTS).toEqual(["a.example", "b.example"]);
  });
});

describe("getNetworkEnv", () => {
  it("needs no DATABASE_URL and keeps an unset HOSTNAME undefined", () => {
    const env = getNetworkEnv({});

    expect(env.HOSTNAME).toBeUndefined();
    expect(env.TOKENSCOPE_PORT).toBe(5299);
  });

  it("names a bad port without printing its value", () => {
    expect(() => getNetworkEnv({ TOKENSCOPE_PORT: "marker-value-1234" })).toThrow(/TOKENSCOPE_PORT/);
  });
});
