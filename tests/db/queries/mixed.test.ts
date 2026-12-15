import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import { SOURCES } from "@/lib/contracts";
import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { getSeries } from "@/server/db/queries/series";
import { getSummary } from "@/server/db/queries/summary";
import type { Range } from "@/server/db/queries/types";

import { openTestDatabase } from "@/../tests/harness/test-pool";

import { SEED_START, generateRows, insertRows, seededRandom } from "./seed";

const REFRESHED_UNTIL = "2026-01-16T00:00:00Z";
const HOUR = 3_600_000;
const RANGE_COUNT = 25;

type Oracle = { requests: number; input: number; cost: number | null; priced: number; unpriced: number };

describe("partly refreshed aggregates", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  async function oracle(r: Range, unit?: string): Promise<Map<string, Oracle>> {
    const bucket = unit ? `time_bucket(INTERVAL '${unit}', event_time)` : "'epoch'::timestamptz";
    const result = await pool.query<{ bucket: Date } & Oracle>(
      `SELECT ${bucket} AS bucket, count(*) AS requests, coalesce(sum(input_tokens), 0) AS input,
              sum(cost_microdollars) AS cost, count(cost_microdollars) AS priced,
              count(*) - count(cost_microdollars) AS unpriced
       FROM api_requests WHERE source = $1 AND event_time >= $2 AND event_time < $3 GROUP BY 1`,
      [r.source, r.from, r.to],
    );
    return new Map(result.rows.map((row) => [row.bucket.toISOString(), row]));
  }

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool });
    const rows = generateRows(5);
    const early = rows.filter((row) => row.at.getTime() < Date.parse(REFRESHED_UNTIL));
    await insertRows(pool, early);
    await pool.query(
      `CALL refresh_continuous_aggregate('spend_1h', '${new Date(SEED_START).toISOString()}', '${REFRESHED_UNTIL}')`,
    );
    await pool.query(
      `CALL refresh_continuous_aggregate('spend_1m', '${new Date(SEED_START).toISOString()}', '${REFRESHED_UNTIL}')`,
    );
    const later = rows.filter((row) => row.at.getTime() >= Date.parse(REFRESHED_UNTIL));
    await insertRows(pool, later);
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  /** Rows that arrive behind the watermark. The view shows them only after the explicit refresh ingestion queues. */
  async function insertLateRowsAndRefresh(): Promise<void> {
    const lateInRefreshed = generateRows(6)
      .slice(0, 60)
      .map((row, index) => ({ ...row, key: `late-${row.source}-${index}`, at: new Date(SEED_START + 12 * HOUR + index * 61_000) }));
    await insertRows(pool, lateInRefreshed);
    await pool.query(
      `CALL refresh_continuous_aggregate('spend_1h', '2026-01-14T12:00:00Z', '2026-01-14T14:00:00Z')`,
    );
    await pool.query(
      `CALL refresh_continuous_aggregate('spend_1m', '2026-01-14T12:00:00Z', '2026-01-14T14:00:00Z')`,
    );
  }

  function ranges(): Range[] {
    const random = seededRandom(123);
    return Array.from({ length: RANGE_COUNT }, (_, index) => {
      const from = SEED_START + Math.floor(random() * 3 * 86_400_000);
      const span = 1 + Math.floor(random() * 2 * 86_400_000);
      return { source: SOURCES[index % SOURCES.length] ?? "live", from: new Date(from), to: new Date(from + span) };
    });
  }

  async function checkSummary(): Promise<void> {
    for (const r of ranges()) {
      const expected = [...(await oracle(r)).values()][0] ?? { requests: 0, input: 0, cost: null, priced: 0, unpriced: 0 };
      const { data } = await getSummary(r);

      expect(data, `${r.source} ${r.from.toISOString()}`).toMatchObject({
        requests: expected.requests,
        costMicrodollars: expected.cost,
        pricedCount: expected.priced,
        unpricedCount: expected.unpriced,
      });
      expect(data.tokens.input).toBe(expected.input);
    }
  }

  async function checkSeries(): Promise<void> {
    for (const r of ranges()) {
      for (const [bucket, unit] of [["1h", "1 hour"], ["1d", "1 day"]] as const) {
        const expected = await oracle(r, unit);
        const { data, context } = await getSeries(r, bucket);
        for (const point of data) {
          const row = expected.get(point.bucket);
          expect(point.requests, `${bucket} ${point.bucket}`).toBe(row?.requests ?? 0);
          expect(point.costMicrodollars).toBe(row?.cost ?? null);
          expect(point.pricedCount).toBe(row?.priced ?? 0);
          expect(point.unpricedCount).toBe(row?.unpriced ?? 0);
        }
        const total = [...expected.values()];
        expect(context.pricedCount).toBe(total.reduce((sum, row) => sum + row.priced, 0));
        expect(context.unpricedCount).toBe(total.reduce((sum, row) => sum + row.unpriced, 0));
      }
    }
  }

  it("matches the raw rows when new rows follow the refreshed prefix", async () => {
    await checkSummary();
    await checkSeries();
  });

  it("matches the raw rows after late rows in a refreshed hour are refreshed", async () => {
    await insertLateRowsAndRefresh();
    await checkSummary();
    await checkSeries();
  });
});
