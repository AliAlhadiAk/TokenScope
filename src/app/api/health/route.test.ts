import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { proxy } from "@/proxy";
import { GET } from "@/app/api/health/route";

afterEach(() => vi.unstubAllEnvs());

function health(headers: Record<string, string>, method = "GET"): NextRequest {
  return new NextRequest("http://localhost:5299/api/health", { method, headers });
}

describe("/api/health", () => {
  it("returns only status ok", async () => {
    expect(await GET().json()).toEqual({ status: "ok" });
  });

  it("is rejected by the proxy for a bad Host and a bad Origin", () => {
    expect(proxy(health({ host: "evil.test" })).status).toBe(403);
    expect(proxy(health({ host: "localhost:5299", origin: "null" })).status).toBe(403);
  });

  it("has no body to cap: the proxy never reads one, and an oversized body does not change the result", async () => {
    const big = new NextRequest("http://localhost:5299/api/health", {
      method: "POST",
      headers: { host: "localhost:5299", "content-type": "application/json" },
      body: "x".repeat(2_000_000),
    });

    expect(proxy(big).status).toBe(200);
    expect(await GET().json()).toEqual({ status: "ok" });
  });
});
