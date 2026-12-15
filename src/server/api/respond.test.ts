import { afterEach, describe, expect, it, vi } from "vitest";

import { ApiError, ok, route } from "@/server/api/respond";

const SECRET = "postgres://user:hunter2@db:5432/x";
const request = new Request("http://localhost:5299/");

afterEach(() => vi.restoreAllMocks());

describe("route", () => {
  it("maps an ApiError to its status and envelope", async () => {
    const handler = route(() => Promise.reject(new ApiError("payload_too_large", "too big")));
    const response = await handler(request);

    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: { code: "payload_too_large", message: "too big" } });
  });

  it("hides a connection string from the response and the log", async () => {
    const out = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const response = await route(() => Promise.reject(new Error(`connect failed ${SECRET}`)))(request);
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(text).not.toContain("hunter2");
    expect(JSON.stringify(out.mock.calls)).not.toContain("hunter2");
    expect(JSON.stringify(out.mock.calls)).toContain("Error");
  });

  it("sends Retry-After on 503", async () => {
    const response = await route(() => Promise.reject(new ApiError("unavailable", "later")))(request);

    expect(response.headers.get("retry-after")).not.toBeNull();
  });
});

describe("ok", () => {
  it("wraps data with its context", async () => {
    const context = { source: "demo", from: "a", to: "b", pricedCount: 1, unpricedCount: 0, estimate: true } as const;
    expect(await ok(context, [1]).json()).toEqual({ context, data: [1] });
  });
});
