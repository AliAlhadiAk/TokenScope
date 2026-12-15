import { describe, expect, it } from "vitest";

import { readBody } from "@/server/api/body";

const OPTIONS = { maxBytes: 8, contentType: "application/json" };

function post(body: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost:5299/x", {
    method: "POST",
    body,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("readBody", () => {
  it("reads a body exactly at the cap", async () => {
    expect((await readBody(post("12345678"), OPTIONS)).byteLength).toBe(8);
  });

  it("rejects one byte over with 413", async () => {
    await expect(readBody(post("123456789"), OPTIONS)).rejects.toMatchObject({ code: "payload_too_large" });
  });

  it("stops at the cap when Content-Length lies", async () => {
    const request = post("123456789012", { "content-length": "2" });
    await expect(readBody(request, OPTIONS)).rejects.toMatchObject({ code: "payload_too_large" });
  });

  it("rejects a wrong content type with 415 and accepts parameters", async () => {
    await expect(readBody(post("{}", { "content-type": "text/plain" }), OPTIONS)).rejects.toMatchObject({
      code: "unsupported_media_type",
    });
    await expect(readBody(post("{}", { "content-type": "application/json; charset=utf-8" }), OPTIONS)).resolves.toBeDefined();
  });
});
