import { describe, expect, it } from "vitest";

import { POST as commit } from "@/app/api/import/commit/route";
import { POST as preview } from "@/app/api/import/preview/route";
import { assistantLine, jsonl } from "@/../fixtures/transcripts/lines";

const BASE = "http://127.0.0.1:5299";
const FILE = jsonl([assistantLine({ requestId: "r1", timestamp: "2026-01-15T12:00:00.000Z" })]);

function post(path: string, init: { origin?: string | null; type: string; body: string }): Request {
  const headers: Record<string, string> = { host: "127.0.0.1:5299", "content-type": init.type };
  if (init.origin !== null) headers.origin = init.origin ?? BASE;
  return new Request(`${BASE}${path}`, { method: "POST", headers, body: init.body });
}

type Envelope = { context: Record<string, unknown>; data: Record<string, unknown>; error?: { code: string } };

describe("import routes", () => {
  it.each([
    ["a missing Origin", null],
    ["a foreign Origin", "http://evil.example"],
  ])("refuse %s on both routes", async (_name, origin) => {
    const a = await preview(post("/api/import/preview", { origin, type: "application/x-ndjson", body: FILE }));
    const b = await commit(post("/api/import/commit", { origin, type: "application/json", body: "{}" }));

    expect([a.status, b.status]).toEqual([403, 403]);
  });

  it("previews a file with context for history and nothing stored in the response body but counts", async () => {
    const response = await preview(post("/api/import/preview", { type: "application/x-ndjson", body: FILE }));
    const body = (await response.json()) as Envelope;

    expect(response.status).toBe(200);
    expect(body.context).toMatchObject({ source: "history", estimate: true });
    expect(body.data).toMatchObject({ requests: 1, records: 1 });
    expect(JSON.stringify(body)).not.toContain("synthetic answer");
  });

  it("answers 422 for no usage and 400 for a bad commit body", async () => {
    const none = await preview(post("/api/import/preview", { type: "application/x-ndjson", body: "hello\n" }));
    const bad = await commit(post("/api/import/commit", { type: "application/json", body: '{"previewId":"nope"}' }));
    const unknown = await commit(post("/api/import/commit", { type: "application/json", body: `{"previewId":"${crypto.randomUUID()}"}` }));

    expect([none.status, bad.status, unknown.status]).toEqual([422, 400, 404]);
  });
});
