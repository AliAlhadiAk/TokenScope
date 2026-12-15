import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import type { UsageRow } from "@/lib/contracts";
import { migrate } from "@/server/db/migrate";
import { refreshPending } from "@/server/db/writer/refresh";
import { writeUsage } from "@/server/db/writer/usage";
import type { WriteMode } from "@/server/db/writer/usage";

import { makeTokens, makeUsageRow } from "@/../tests/factories/usage";
import { openTestDatabase } from "@/../tests/harness/test-pool";
import { select } from "./select";
import type { Count } from "./select";

const VIEWS = ["spend_1m", "spend_1h", "spend_1d"] as const;
const AFTER_ALL_ROWS = new Date("2026-03-01T00:00:00.000Z");

function row(source: UsageRow["source"], key: string, input: number, at: string): UsageRow {
  return makeUsageRow({
    source,
    eventKey: key,
    eventTime: new Date(at),
    tokens: makeTokens({ input, output: 7 }),
    cost: { microdollars: input * 3, origin: "reported", priceVersion: null },
  });
}

describe("refreshPending", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  const write = (rows: readonly UsageRow[], mode: WriteMode) => writeUsage(rows, mode, { pool });
  const refresh = (now: Date) => refreshPending(now, { pool });

  async function expectAggregatesEqualRaw(): Promise<void> {
    const raw = (
      await pool.query(
        `SELECT source, count(*)::int AS requests, sum(input_tokens)::int AS input, sum(cost_microdollars)::int AS cost
         FROM api_requests GROUP BY source ORDER BY source`,
      )
    ).rows;
    for (const view of VIEWS) {
      const aggregated = (
        await pool.query(
          `SELECT source, sum(request_count)::int AS requests, sum(input_tokens)::int AS input,
                  sum(priced_cost_microdollars)::int AS cost
           FROM ${view} GROUP BY source ORDER BY source`,
        )
      ).rows;
      expect(aggregated, view).toEqual(raw);
    }
  }

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    await migrate({ pool });
  });

  afterAll(() => close());

  it("reports nothing refreshed when no range is pending", async () => {
    expect(await refresh(AFTER_ALL_ROWS)).toEqual({ refreshed: false, reason: "nothing-pending" });
  });

  it("reports a held lock instead of nothing pending", async () => {
    const holder = await pool.connect();
    await holder.query("SELECT pg_advisory_lock(7405117)");
    await write([row("history", "lock-1", 1, "2026-01-05T00:00:00.000Z")], "first-wins");

    const result = await refresh(AFTER_ALL_ROWS);
    await holder.query("SELECT pg_advisory_unlock(7405117)");
    holder.release();

    expect(result).toEqual({ refreshed: false, reason: "lock-held" });
    await refresh(AFTER_ALL_ROWS);
  });

  it("makes every aggregate equal the raw totals per source after a backfill", async () => {
    await write(
      [
        row("live", "l1", 100, "2026-01-10T01:00:10.000Z"),
        row("live", "l2", 200, "2026-01-11T23:59:59.000Z"),
        row("history", "l1", 300, "2026-01-10T01:00:10.000Z"),
        row("claude-local", "c1", 50, "2026-01-12T05:30:00.000Z"),
      ],
      "first-wins",
    );

    const result = await refresh(AFTER_ALL_ROWS);

    expect(result).toEqual({ refreshed: true });
    await expectAggregatesEqualRaw();
    const [pending] = await select<Count>(pool, "SELECT count(*)::int AS n FROM pending_refreshes");
    expect(pending?.n).toBe(0);
  });

  it("matches the raw totals when a snapshot was replaced after an earlier refresh", async () => {
    await write([row("claude-local", "c2", 10, "2026-01-12T05:31:00.000Z")], "keep-largest");
    await refresh(AFTER_ALL_ROWS);

    await write([row("claude-local", "c2", 90, "2026-01-12T05:31:00.000Z")], "keep-largest");
    await refresh(AFTER_ALL_ROWS);

    await expectAggregatesEqualRaw();
    const stored = await select<{ input_tokens: number }>(pool, "SELECT input_tokens FROM spend_1d WHERE source = 'claude-local'");
    expect(stored.map((r) => r.input_tokens)).toEqual([140]);
  });

  it("deletes only the ranges it read", async () => {
    await write([row("live", "late-1", 1, "2026-01-13T00:00:00.000Z")], "first-wins");
    // A range committed after the refresh has read the table is not visible to it.
    const writer = await pool.connect();
    await writer.query("BEGIN");
    await writer.query("INSERT INTO pending_refreshes (from_time, to_time) VALUES ('2026-01-14T00:00:00Z', '2026-01-14T00:00:01Z')");

    await refresh(AFTER_ALL_ROWS);
    await writer.query("COMMIT");
    writer.release();

    const left = await select<{ from_time: Date }>(pool, "SELECT from_time FROM pending_refreshes");
    expect(left.map((r) => r.from_time.toISOString())).toEqual(["2026-01-14T00:00:00.000Z"]);
    await pool.query("DELETE FROM pending_refreshes");
  });

  it("still counts a row written into the current bucket after a refresh", async () => {
    const now = new Date("2026-02-01T12:30:30.000Z");
    await write([row("demo", "now-1", 10, "2026-02-01T12:30:05.000Z")], "first-wins");
    await refresh(now);

    await write([row("demo", "now-2", 20, "2026-02-01T12:30:15.000Z")], "first-wins");
    await refresh(now);

    // spend_1d is excluded on purpose: it does not read rows written after its refresh.
    for (const view of ["spend_1m", "spend_1h"]) {
      const [result] = await select<{ n: number; input: number }>(pool, `SELECT sum(request_count)::int AS n, sum(input_tokens)::int AS input FROM ${view} WHERE source = 'demo'`);
      expect(result, view).toEqual({ n: 2, input: 30 });
    }
  });
});
