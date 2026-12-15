import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import { migrate } from "@/server/db/migrate";

import { openTestDatabase } from "@/../tests/harness/test-pool";

const WINDOW_START = "2026-01-15T00:00:00Z";
const WINDOW_END = "2026-01-16T00:00:00Z";

type Row = { source: string; key: string; at: string; cost: number | null };

async function insert(pool: Pool, row: Row): Promise<void> {
  await pool.query(
    `INSERT INTO api_requests (source, event_key, event_time, model, input_tokens, output_tokens, cost_microdollars)
     VALUES ($1, $2, $3, 'claude-test-model', 100, 50, $4)`,
    [row.source, row.key, row.at, row.cost],
  );
}

async function refresh(pool: Pool): Promise<void> {
  for (const view of ["spend_1m", "spend_1h", "spend_1d"]) {
    await pool.query(`CALL refresh_continuous_aggregate('${view}', '${WINDOW_START}', '${WINDOW_END}')`);
  }
}

describe("spend aggregates", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    await migrate({ pool });
    await insert(pool, { source: "live", key: "a", at: "2026-01-15T12:00:10Z", cost: 2000 });
    await insert(pool, { source: "live", key: "b", at: "2026-01-15T12:00:20Z", cost: null });
    await insert(pool, { source: "history", key: "a", at: "2026-01-15T12:00:30Z", cost: 500 });
  });

  afterAll(() => close());

  it("counts an unpriced row without touching the cost sum", async () => {
    await refresh(pool);

    const result = await pool.query(
      `SELECT request_count, priced_cost_microdollars, priced_count, unpriced_count
       FROM spend_1h WHERE source = 'live'`,
    );

    expect(result.rows).toEqual([
      { request_count: 2, priced_cost_microdollars: 2000, priced_count: 1, unpriced_count: 1 },
    ]);
  });

  it("keeps sources separate at every level", async () => {
    await refresh(pool);

    for (const view of ["spend_1m", "spend_1h", "spend_1d"]) {
      const result = await pool.query(
        `SELECT source, request_count, input_tokens FROM ${view} ORDER BY source`,
      );
      expect(result.rows).toEqual([
        { source: "history", request_count: 1, input_tokens: 100 },
        { source: "live", request_count: 2, input_tokens: 200 },
      ]);
    }
  });

  it("matches raw totals after refresh", async () => {
    await refresh(pool);

    const raw = await pool.query(
      "SELECT sum(cost_microdollars)::bigint AS cost FROM api_requests WHERE source = 'live'",
    );
    const daily = await pool.query(
      "SELECT priced_cost_microdollars AS cost FROM spend_1d WHERE source = 'live'",
    );

    expect(daily.rows).toEqual(raw.rows);
  });

  it("reads rows not yet refreshed from the raw table", async () => {
    await insert(pool, { source: "demo", key: "late", at: "2026-01-15T13:00:00Z", cost: 7 });

    const result = await pool.query("SELECT request_count FROM spend_1h WHERE source = 'demo'");

    expect(result.rows).toEqual([{ request_count: 1 }]);
  });

  async function totals(view: string, source: string): Promise<unknown> {
    const result = await pool.query(
      `SELECT sum(request_count)::bigint AS request_count, sum(input_tokens)::bigint AS input_tokens,
              sum(priced_cost_microdollars)::bigint AS priced_cost_microdollars,
              sum(priced_count)::bigint AS priced_count
       FROM ${view} WHERE source = $1`,
      [source],
    );
    return result.rows[0];
  }

  async function seedFreshRows(source: string): Promise<unknown> {
    await refresh(pool);
    await insert(pool, { source, key: "x", at: "2026-01-15T14:00:10Z", cost: 300 });
    await insert(pool, { source, key: "y", at: "2026-01-15T14:00:20Z", cost: null });
    const raw = await pool.query(
      `SELECT count(*)::bigint AS request_count, sum(input_tokens)::bigint AS input_tokens,
              sum(cost_microdollars)::bigint AS priced_cost_microdollars,
              count(cost_microdollars)::bigint AS priced_count
       FROM api_requests WHERE source = $1`,
      [source],
    );
    return raw.rows[0];
  }

  it("reads rows inserted after a refresh through spend_1m and spend_1h without refreshing", async () => {
    const raw = await seedFreshRows("fresh-a");

    expect(await totals("spend_1m", "fresh-a")).toEqual(raw);
    expect(await totals("spend_1h", "fresh-a")).toEqual(raw);
  });

  // Observed: spend_1d does not read rows behind its refresh watermark until it is refreshed.
  // Query code must therefore read raw rows for any range spend_1d has not refreshed.
  it("shows rows inserted after a refresh in spend_1d only once it is refreshed", async () => {
    const raw = await seedFreshRows("fresh-b");

    const before = await totals("spend_1d", "fresh-b");
    await refresh(pool);
    const after = await totals("spend_1d", "fresh-b");

    expect(before).toEqual({ request_count: null, input_tokens: null, priced_cost_microdollars: null, priced_count: null });
    expect(after).toEqual(raw);
  });
});
