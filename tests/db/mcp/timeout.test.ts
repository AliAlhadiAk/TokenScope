import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { withReadOnly } from "@/server/db/read";

import { openTestDatabase } from "@/../tests/harness/test-pool";

import { callTool } from "./helpers";

vi.mock("@/server/db/queries/summary", () => ({
  getSummary: () => withReadOnly((client) => client.query("SELECT pg_sleep(30) AS slow_marker")),
  readTotals: vi.fn(),
}));

describe("mcp statement timeout", () => {
  let close: () => Promise<void>;

  beforeAll(async () => {
    const database = await openTestDatabase();
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool: database.pool });
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  it("cancels a slow query at 5 seconds and returns an error without SQL", async () => {
    const started = Date.now();
    const result = await callTool("run_report", {
      report: "token_mix",
      source: "live",
      from: "2026-01-01T00:00:00Z",
      to: "2026-01-02T00:00:00Z",
    });

    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.isError).toBe(true);
    expect(result.json?.error?.code).toBe("unavailable");
    expect(result.raw).not.toMatch(/pg_sleep|slow_marker|SELECT/i);
  });
});
