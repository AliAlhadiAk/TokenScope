import { describe, expect, it } from "vitest";

import { buildAllowlist, checkRequest, requireSameOrigin } from "@/server/security/request-guard";

const ALLOWED = ["localhost:5299", "127.0.0.1:5299", "[::1]:5299"];

function req(headers: Record<string, string>): Request {
  return new Request("http://localhost:5299/", { headers });
}

describe("checkRequest", () => {
  it.each(ALLOWED)("accepts host %s", (host) => {
    expect(checkRequest(req({ host }), ALLOWED)).toBe("ok");
  });

  it("rejects a wrong port, a foreign host, and a missing host", () => {
    expect(checkRequest(req({ host: "localhost:1" }), ALLOWED)).toBe("bad-host");
    expect(checkRequest(req({ host: "evil.test" }), ALLOWED)).toBe("bad-host");
    expect(checkRequest(new Request("http://localhost:5299/"), ALLOWED)).toBe("bad-host");
  });

  it("allows a missing Origin and a matching one", () => {
    expect(checkRequest(req({ host: "[::1]:5299" }), ALLOWED)).toBe("ok");
    expect(checkRequest(req({ host: "localhost:5299", origin: "http://127.0.0.1:5299" }), ALLOWED)).toBe("ok");
  });

  it("rejects a foreign, null, or malformed Origin", () => {
    for (const origin of ["http://evil.test", "null", "not a url"]) {
      expect(checkRequest(req({ host: "localhost:5299", origin }), ALLOWED)).toBe("bad-origin");
    }
  });
});

describe("requireSameOrigin", () => {
  it("accepts an Origin equal to Host", () => {
    expect(() => requireSameOrigin(req({ host: "localhost:5299", origin: "http://localhost:5299" }))).not.toThrow();
  });

  it("rejects missing, null, and different origins", () => {
    expect(() => requireSameOrigin(req({ host: "localhost:5299" }))).toThrow();
    expect(() => requireSameOrigin(req({ host: "localhost:5299", origin: "null" }))).toThrow();
    expect(() => requireSameOrigin(req({ host: "localhost:5299", origin: "http://127.0.0.1:5299" }))).toThrow();
  });
});

describe("buildAllowlist", () => {
  it("uses the published port, which can differ from the in-container PORT", () => {
    const list = buildAllowlist(["localhost", "[::1]"], 5299);

    expect(list).toEqual(["localhost:5299", "[::1]:5299"]);
    expect(checkRequest(req({ host: "localhost:8080" }), list)).toBe("bad-host");
    expect(checkRequest(req({ host: "localhost:5299" }), list)).toBe("ok");
  });

  it("keeps a port an entry carries and lowercases", () => {
    expect(buildAllowlist(["Gateway.Test:8443"], 5299)).toEqual(["gateway.test:8443"]);
  });
});
