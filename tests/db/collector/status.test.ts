import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { NextRequest } from "next/server";

import { GET } from "@/app/api/ingestion/status/route";
import { proxy } from "@/proxy";
import { closePool } from "@/server/db/pool";
import { refreshPending } from "@/server/db/writer/refresh";

import { PROJECTS_FIXTURE } from "@/../fixtures/transcripts/lines";
import { openHarness } from "./helpers";
import type { Harness } from "./helpers";

type StatusBody = {
  context: { source: string; from: string; to: string; pricedCount: number; unpricedCount: number; estimate: boolean };
  data: { lastScanAt: string | null; refreshPending: boolean; collector: { lastScan: { inserted: number } | null } };
};

async function status(): Promise<{ code: number; body: StatusBody; text: string }> {
  const response = await GET(new Request("http://localhost:5299/api/ingestion/status"));
  const text = await response.text();
  return { code: response.status, body: JSON.parse(text) as StatusBody, text };
}

describe("GET /api/ingestion/status", () => {
  let h: Harness;

  beforeAll(async () => {
    h = await openHarness(PROJECTS_FIXTURE);
    const url = new URL(String(h.pool.options.connectionString));
    process.env.DATABASE_URL = url.toString();
  });

  afterAll(async () => {
    await closePool();
    await h.close();
  });

  it("reports the last scan, pending refresh and claude-local coverage", async () => {
    await h.scan();

    const { code, body } = await status();

    expect(code).toBe(200);
    expect(body.context).toMatchObject({ source: "claude-local", pricedCount: 5, unpricedCount: 2, estimate: true });
    expect(body.context.from).toBe("2026-01-15T10:00:07.000Z");
    expect(body.data.lastScanAt).toMatch(/Z$/);
    expect(body.data.refreshPending).toBe(true);
    expect(body.data.collector.lastScan?.inserted).toBe(7);
  });

  it("clears pending refresh once the closed ranges are refreshed", async () => {
    await refreshPending(new Date("2026-02-01T00:00:00.000Z"), { pool: h.pool });

    const { body } = await status();

    expect(body.data.refreshPending).toBe(false);
  });

  it.each([
    [{ host: "evil.test" }],
    [{ host: "localhost:5299", origin: "http://evil.test" }],
  ])("is refused by the proxy for %j", (headers) => {
    const request = new NextRequest("http://localhost:5299/api/ingestion/status", { headers });

    expect(proxy(request).status).toBe(403);
  });

  it("contains no file names, paths or hashes", async () => {
    const { text } = await status();

    expect(text).not.toContain("synthetic-alpha");
    expect(text).not.toContain("session.jsonl");
    expect(text).not.toContain(h.root);
    expect(text).not.toMatch(/[0-9a-f]{64}/);
  });
});
