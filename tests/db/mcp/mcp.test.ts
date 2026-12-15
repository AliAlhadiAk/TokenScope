import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { DELETE, GET, POST } from "@/app/mcp/route";
import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { proxy } from "@/proxy";

import { openTestDatabase } from "@/../tests/harness/test-pool";

import { BASE, MCP_HEADERS, callTool, rpc } from "./helpers";

type Seed = [source: string, key: string, time: string, model: string, cost: number | null, input: number];

const day = (d: number, month = "02"): string => `2026-${month}-${String(d).padStart(2, "0")}T12:00:00Z`;

function seeds(): Seed[] {
  const rows: Seed[] = [];
  // January: "a" has more requests, "b" costs more.
  for (let i = 0; i < 5; i += 1) rows.push(["live", `a${i}`, `2026-01-10T0${i}:00:00Z`, "model-a", 100, 10]);
  rows.push(["live", "b0", "2026-01-10T09:00:00Z", "model-b", 900, 20]);
  rows.push(["live", "u0", "2026-01-10T10:00:00Z", "model-u", null, 7]);
  rows.push(["demo", "d0", "2026-01-10T10:00:00Z", "model-demo", 99_999, 1]);
  // February: one clear spike (day 4) in eight days.
  for (let d = 1; d <= 8; d += 1) rows.push(["live", `f${d}`, day(d), "model-a", d === 4 ? 5000 : 100, 1]);
  // March: flat. April: three buckets only. May: unpriced only.
  for (let d = 1; d <= 7; d += 1) rows.push(["live", `m${d}`, day(d, "03"), "model-a", 100, 1]);
  for (let d = 1; d <= 3; d += 1) rows.push(["live", `p${d}`, day(d, "04"), "model-a", d === 2 ? 9000 : 100, 1]);
  for (let d = 1; d <= 7; d += 1) rows.push(["live", `n${d}`, day(d, "05"), "model-u", null, 1]);
  return rows;
}

const JAN = { from: "2026-01-01T00:00:00Z", to: "2026-02-01T00:00:00Z" };

describe("mcp endpoint", () => {
  let close: () => Promise<void>;

  beforeAll(async () => {
    const database = await openTestDatabase();
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool: database.pool });
    for (const [source, key, time, model, cost, input] of seeds()) {
      await database.pool.query(
        `INSERT INTO api_requests (source, event_key, event_time, model, input_tokens, output_tokens, cost_microdollars)
         VALUES ($1, $2, $3, $4, $5, 1, $6)`,
        [source, key, time, model, input, cost],
      );
    }
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  it("initializes and lists exactly the four tools, all read-only", async () => {
    const init = await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "test", version: "0" },
    });
    expect(init.status).toBe(200);
    const list = (await (await rpc("tools/list")).json()) as {
      result: { tools: { name: string; description: string; annotations: { readOnlyHint: boolean } }[] };
    };
    const tools = list.result.tools;
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      "find_spend_spikes",
      "get_daily_spend",
      "get_spend_breakdown",
      "run_report",
    ]);
    expect(tools.every((tool) => tool.annotations.readOnlyHint && /estimate/i.test(tool.description))).toBe(true);
  });

  it("breakdown is costliest first, one source, with context", async () => {
    const result = await callTool("get_spend_breakdown", { source: "live", ...JAN });

    expect(result.isError).toBe(false);
    expect(result.json?.context).toMatchObject({ source: "live", pricedCount: 6, unpricedCount: 1, estimate: true });
    expect(result.json?.context.from).toBe("2026-01-01T00:00:00.000Z");
    expect(result.json?.data.map((row) => row.model)).toEqual(["model-b", "model-a", "model-u"]);
    expect(result.raw).not.toContain("model-demo");
    expect(result.json?.data[2]?.costMicrodollars).toBeNull();
  });

  it("breakdown says when rows were cut by limit", async () => {
    const result = await callTool("get_spend_breakdown", { source: "live", ...JAN, limit: 1 });

    expect(result.json?.data).toHaveLength(1);
    expect(result.json?.truncated).toBe(true);
  });

  it("daily spend returns one point per UTC day", async () => {
    const result = await callTool("get_daily_spend", { source: "live", ...JAN });

    expect(result.json?.data).toHaveLength(31);
    expect(result.json?.context.source).toBe("live");
  });

  it("finds a clear spike", async () => {
    const result = await callTool("find_spend_spikes", {
      source: "live",
      from: "2026-02-01T00:00:00Z",
      to: "2026-02-09T00:00:00Z",
      bucket: "day",
    });

    expect(result.json?.data).toHaveLength(1);
    expect(result.json?.data[0]).toMatchObject({ bucket: "2026-02-04T00:00:00.000Z", costMicrodollars: 5000 });
    expect(result.json?.analysis.medianCostMicrodollars).toBe(100);
  });

  it("reports no spikes for a flat series", async () => {
    const result = await callTool("find_spend_spikes", {
      source: "live",
      from: "2026-03-01T00:00:00Z",
      to: "2026-03-08T00:00:00Z",
    });

    expect(result.json?.data).toEqual([]);
    expect(result.json?.analysis.reason).toBeNull();
  });

  it("gives no spikes and a reason with fewer than five buckets", async () => {
    const result = await callTool("find_spend_spikes", {
      source: "live",
      from: "2026-04-01T00:00:00Z",
      to: "2026-04-04T00:00:00Z",
    });

    expect(result.json?.data).toEqual([]);
    expect(result.json?.analysis.reason).toMatch(/at least 5/);
  });

  it("gives no spikes when every row is unpriced", async () => {
    const result = await callTool("find_spend_spikes", {
      source: "live",
      from: "2026-05-01T00:00:00Z",
      to: "2026-05-08T00:00:00Z",
    });

    expect(result.json?.data).toEqual([]);
    expect(result.json?.analysis).toMatchObject({ nonemptyBuckets: 0, medianCostMicrodollars: null });
  });

  it("runs the three named reports", async () => {
    const unpriced = await callTool("run_report", { report: "unpriced_models", source: "live", ...JAN });
    const mix = await callTool("run_report", { report: "token_mix", source: "live", ...JAN });
    const hours = await callTool("run_report", { report: "busiest_hours", source: "live", ...JAN });

    expect(unpriced.json?.data).toEqual([{ model: "model-u", requests: 1 }]);
    expect(mix.json?.data.totalTokens).toBe(5 * 10 + 20 + 7 + 7);
    expect(hours.json?.data.reduce((sum, row) => sum + row.requests, 0)).toBe(7);
    for (const result of [unpriced, mix, hours]) expect(result.json?.context.source).toBe("live");
  });

  it.each([
    ["a missing source", { from: JAN.from, to: JAN.to }],
    ["an unknown key", { source: "live", ...JAN, extra: 1 }],
    ["a reversed range", { source: "live", from: JAN.to, to: JAN.from }],
    ["SQL in source", { source: "live'; DROP TABLE api_requests;--", ...JAN }],
    ["SQL in from", { source: "live", from: "1; SELECT pg_sleep(9)", to: JAN.to }],
    ["SQL in to", { source: "live", from: JAN.from, to: "' OR 1=1 --" }],
  ])("rejects %s", async (_label, args) => {
    const result = await callTool("get_daily_spend", args);

    expect(result.isError).toBe(true);
    expect(result.raw).not.toMatch(/FROM api_requests|spend_1/i);
  });

  it("rejects SQL in the enum fields and out-of-range thresholds", async () => {
    const bucket = await callTool("find_spend_spikes", { source: "live", ...JAN, bucket: "day; --" });
    const named = await callTool("run_report", { report: "x'; --", source: "live", ...JAN });
    const low = await callTool("find_spend_spikes", { source: "live", ...JAN, threshold: 1 });
    const high = await callTool("find_spend_spikes", { source: "live", ...JAN, threshold: 11 });

    expect([bucket, named, low, high].every((result) => result.isError)).toBe(true);
  });

  it("answers GET and DELETE with 405", () => {
    expect(GET().status).toBe(405);
    expect(DELETE().status).toBe(405);
  });

  it("rejects a body over 256 KiB", async () => {
    const response = await POST(
      new Request(BASE, { method: "POST", headers: MCP_HEADERS, body: "x".repeat(256 * 1024 + 1) }),
    );

    expect(response.status).toBe(413);
  });

  it("rejects a foreign Host and a foreign Origin before the route", () => {
    const host = proxy(new NextRequest(BASE, { method: "POST", headers: { host: "evil.test" } }));
    const origin = proxy(
      new NextRequest(BASE, { method: "POST", headers: { host: "127.0.0.1:5299", origin: "http://evil.test" } }),
    );

    expect(host.status).toBe(403);
    expect(origin.status).toBe(403);
  });
});
