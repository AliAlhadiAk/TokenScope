import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Pool } from "pg";
import { NextRequest } from "next/server";

import { GET as getStatus } from "@/app/api/ingestion/status/route";
import { MAX_LOGS_BODY_BYTES, POST } from "@/app/v1/logs/route";
import { closePool } from "@/server/db/pool";
import { migrate } from "@/server/db/migrate";
import { QUEUE_CAPACITY, drain, enqueue, queueStatus, resetQueue } from "@/server/ingestion/live/queue";
import { proxy } from "@/proxy";

import { exportOf, otherEvent, requestEvent, SYNTHETIC_ACCOUNT, SYNTHETIC_EMAIL, SYNTHETIC_PROMPT } from "@/../fixtures/otlp/exports";
import { makeUsageRow } from "@/../tests/factories/usage";
import { openTestDatabase } from "@/../tests/harness/test-pool";

const URL_LOGS = "http://localhost:5299/v1/logs";

function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const raw = typeof body === "string" ? body : JSON.stringify(body);
  return POST(new Request(URL_LOGS, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: raw }));
}

type Stored = { source: string; event_key: string; cost_microdollars: number | null; cost_origin: string | null };

describe("POST /v1/logs", () => {
  let pool: Pool;
  let close: () => Promise<void>;
  const rows = async () =>
    (await pool.query<Stored>("SELECT source, event_key, cost_microdollars, cost_origin FROM api_requests ORDER BY event_key")).rows;

  // A fresh database per test keeps rows from leaking between tests without deleting any.
  beforeEach(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool });
    resetQueue();
  });

  afterEach(async () => {
    await closePool();
    await close();
  });

  it("answers 200 with {} and stores the request under live with its reported cost", async () => {
    const response = await post(exportOf(requestEvent()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({});

    await drain({ pool });

    const stored = await rows();
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ source: "live", cost_microdollars: 12_300, cost_origin: "reported" });
  });

  it("counts the same export sent twice once", async () => {
    const body = exportOf(requestEvent());
    await post(body);
    await drain({ pool });
    await post(body);
    await drain({ pool });
    expect(await rows()).toHaveLength(1);
  });

  it("never persists email, account or prompt text", async () => {
    await post(exportOf(requestEvent(), otherEvent()));
    await drain({ pool });
    const dump = JSON.stringify((await pool.query("SELECT * FROM api_requests")).rows);
    for (const secret of [SYNTHETIC_EMAIL, SYNTHETIC_PROMPT, "synthetic-session-1", "req_synthetic_0001"]) {
      expect(dump).not.toContain(secret);
    }
  });

  it("succeeds when a valid export has no usage", async () => {
    const response = await post(exportOf(otherEvent()));
    expect(response.status).toBe(200);
    expect(queueStatus().depth).toBe(0);
  });

  it("refuses a batch that does not fit with 503 and Retry-After, and takes it after a drain", async () => {
    enqueue(Array.from({ length: QUEUE_CAPACITY }, (_, i) => makeUsageRow({ source: "live", eventKey: `fill${i}` })));
    const refused = await post(exportOf(requestEvent()));
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).not.toBeNull();
    expect(queueStatus().refusedBatches).toBe(1);

    await drain({ pool });
    expect((await post(exportOf(requestEvent()))).status).toBe(200);
    await drain({ pool });
    expect(await rows()).toHaveLength(QUEUE_CAPACITY + 1);
  });

  it("loses and duplicates nothing across a database outage", async () => {
    await post(exportOf(requestEvent({ requestId: "req_a" }), requestEvent({ requestId: "req_b" })));
    const down = { connect: () => Promise.reject(new Error("down")) } as unknown as Pool;
    await expect(drain({ pool: down })).rejects.toThrow("down");
    expect(queueStatus().depth).toBe(2);

    await drain({ pool });
    await post(exportOf(requestEvent({ requestId: "req_a" })));
    await drain({ pool });

    expect(await rows()).toHaveLength(2);
    expect(queueStatus().depth).toBe(0);
  });

  it("rejects compressed bodies, wrong types, bad JSON and oversized bodies", async () => {
    expect((await post(exportOf(requestEvent()), { "content-encoding": "gzip" })).status).toBe(415);
    expect((await post(exportOf(requestEvent()), { "content-type": "application/x-protobuf" })).status).toBe(415);
    expect((await post("{not json")).status).toBe(400);
    expect((await post(" ".repeat(MAX_LOGS_BODY_BYTES + 1))).status).toBe(413);
    expect(queueStatus().depth).toBe(0);
  });

  it("is guarded by the proxy: no Origin passes, foreign Host or Origin do not", () => {
    const make = (headers: Record<string, string>) => new NextRequest(URL_LOGS, { method: "POST", headers });
    expect(proxy(make({ host: "localhost:5299" })).status).toBe(200);
    expect(proxy(make({ host: "evil.test" })).status).toBe(403);
    expect(proxy(make({ host: "localhost:5299", origin: "http://evil.test" })).status).toBe(403);
  });

  it("reports queue depth, capacity and refused batches in the status", async () => {
    await post(exportOf(requestEvent()));
    const body = (await (await getStatus(new Request("http://localhost:5299/api/ingestion/status"))).json()) as {
      data: { live: { source: string; depth: number; capacity: number; refusedBatches: number } };
    };
    expect(body.data.live).toEqual({ source: "live", depth: 1, capacity: QUEUE_CAPACITY, refusedBatches: 0 });
  });

  function minimalExport(count: number): string {
    const attr = (key: string, value: Record<string, string>) => ({ key, value });
    const events = Array.from({ length: count }, (_, i) => ({
      timeUnixNano: "1768478400000000000",
      attributes: [
        attr("event.name", { stringValue: "api_request" }),
        attr("request_id", { stringValue: `req_min_${i}` }),
        attr("input_tokens", { intValue: "1" }),
        attr("output_tokens", { intValue: "1" }),
      ],
    }));
    return JSON.stringify(exportOf(...events));
  }

  it("answers 413, not a retryable 503, for more events than the queue could ever hold", async () => {
    const body = minimalExport(QUEUE_CAPACITY + 1);
    expect(body.length).toBeLessThan(MAX_LOGS_BODY_BYTES);

    const response = await post(body);

    expect(response.status).toBe(413);
    expect(response.headers.get("retry-after")).toBeNull();
    expect(queueStatus()).toMatchObject({ depth: 0, refusedBatches: 0 });
  });

  it("accepts exactly the queue capacity on an empty queue", async () => {
    const response = await post(minimalExport(QUEUE_CAPACITY));

    expect(response.status).toBe(200);
    expect(queueStatus().depth).toBe(QUEUE_CAPACITY);
  });

  it("keeps exactly one row and one key when a write fails after the keys were claimed", async () => {
    await post(exportOf(requestEvent()));
    const failing = {
      connect: async () => {
        const client = await pool.connect();
        const holder = client as unknown as { query: (...args: unknown[]) => unknown };
        const original = holder.query;
        const query = original.bind(client);
        const release = client.release.bind(client);
        // The pooled client is reused, so the patch must come off when it is released.
        client.release = (error?: boolean | Error) => {
          holder.query = original;
          release(error);
        };
        holder.query = (...args: unknown[]) => {
          if (typeof args[0] !== "string") throw new Error("copy failed");
          return query(...args);
        };
        return client;
      },
    } as unknown as Pool;
    await expect(drain({ pool: failing })).rejects.toThrow("copy failed");
    const none = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM request_keys");
    expect(none.rows[0]?.n).toBe(0);
    expect(queueStatus().depth).toBe(1);

    await drain({ pool });
    await drain({ pool });

    const keys = await pool.query<{ n: number }>("SELECT count(*)::int AS n FROM request_keys");
    expect(keys.rows[0]?.n).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("writes no identifying text to the logs while handling a request", async () => {
    const lines: string[] = [];
    for (const method of ["log", "error", "warn"] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    }
    await post(exportOf(requestEvent(), otherEvent()));
    await drain({ pool });
    const output = lines.join("\n");
    expect(output).toContain("live.logs_received");
    for (const secret of [SYNTHETIC_EMAIL, SYNTHETIC_ACCOUNT, SYNTHETIC_PROMPT, "synthetic-session-1", "req_synthetic_0001"]) {
      expect(output).not.toContain(secret);
    }
    vi.restoreAllMocks();
  });
});
