import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { proxy } from "@/proxy";

function get(headers: Record<string, string>): NextRequest {
  return new NextRequest("http://localhost:5299/", { headers });
}

afterEach(() => vi.unstubAllEnvs());

describe("proxy", () => {
  it("returns the 403 envelope for a bad Host", async () => {
    const response = proxy(get({ host: "evil.test" }));

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: { code: "forbidden", message: "Host not allowed" } });
  });

  it("returns 403 for a bad Origin", () => {
    expect(proxy(get({ host: "localhost:5299", origin: "http://evil.test" })).status).toBe(403);
  });

  it("passes a good Host without DATABASE_URL", () => {
    vi.stubEnv("DATABASE_URL", "");
    const response = proxy(get({ host: "localhost:5299" }));

    expect(response.status).toBe(200);
    expect(response.headers.get("x-middleware-next")).toBe("1");
  });

  it("follows TOKENSCOPE_PORT, not PORT", () => {
    vi.stubEnv("TOKENSCOPE_PORT", "6000");
    vi.stubEnv("PORT", "8080");

    expect(proxy(get({ host: "localhost:6000" })).status).toBe(200);
    expect(proxy(get({ host: "localhost:8080" })).status).toBe(403);
  });
});
