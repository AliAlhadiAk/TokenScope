import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import { SOURCES } from "@/lib/contracts";
import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { getModelBreakdown, getUnpricedModels } from "@/server/db/queries/models";
import { getSeries } from "@/server/db/queries/series";
import { getSummary } from "@/server/db/queries/summary";
import { QueryRangeError } from "@/server/db/queries/types";
import type { Bucket, Range } from "@/server/db/queries/types";

import { openTestDatabase } from "@/../tests/harness/test-pool";

import { SEED_END, SEED_START, generateRows, insertRows, refreshAll, seededRandom } from "./seed";

const GENERATED_RANGES = 40;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function range(from: string, to: string, source: Range["source"] = "live"): Range {
  return { source, from: new Date(from), to: new Date(to) };
}

const FIXED_RANGES: Range[] = [
  range("2026-01-15T10:30:00Z", "2026-01-15T14:15:00Z"),
  range("2026-01-15T10:00:00Z", "2026-01-15T14:00:00Z"),
  range("2026-01-15T10:10:00Z", "2026-01-15T10:50:00Z"),
  range("2026-01-15T10:30:00Z", "2026-01-15T11:30:00Z"),
  range("2026-01-15T22:40:00Z", "2026-01-16T02:20:00Z"),
  range("2026-01-15T00:00:00Z", "2026-01-16T00:00:00Z"),
  range("2026-01-14T00:00:00Z", "2026-01-18T00:00:00Z", "history"),
  range("2026-01-15T10:00:00.250Z", "2026-01-15T10:00:00.750Z"),
];

function generatedRanges(): Range[] {
  const random = seededRandom(7);
  const ranges: Range[] = [];
  for (let index = 0; index < GENERATED_RANGES; index += 1) {
    const from = SEED_START + Math.floor(random() * (SEED_END - SEED_START - MINUTE));
    const span = 1 + Math.floor(random() * Math.min(SEED_END - from, 3 * DAY));
    const source = SOURCES[index % SOURCES.length] ?? "live";
    ranges.push({ source, from: new Date(from), to: new Date(from + span) });
  }
  return ranges;
}

const ALL_RANGES = [...FIXED_RANGES, ...generatedRanges()];

function sumCost(a: number | null, b: number | null): number | null {
  if (a === null) return b;
  return b === null ? a : a + b;
}

type RawTotals = { requests: number; input: number; output: number; cost: number | null; priced: number; unpriced: number };

describe("queries", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  async function raw(r: Range): Promise<RawTotals> {
    const result = await pool.query(
      `SELECT count(*) AS requests, coalesce(sum(input_tokens), 0) AS input, coalesce(sum(output_tokens), 0) AS output,
              sum(cost_microdollars) AS cost, count(cost_microdollars) AS priced,
              count(*) - count(cost_microdollars) AS unpriced
       FROM api_requests WHERE source = $1 AND event_time >= $2 AND event_time < $3`,
      [r.source, r.from, r.to],
    );
    return result.rows[0] as RawTotals;
  }

  async function expectSummaryMatchesRaw(r: Range): Promise<void> {
    const expected = await raw(r);
    const { data, context } = await getSummary(r);
    expect(data.requests, `${r.source} ${r.from.toISOString()} ${r.to.toISOString()}`).toBe(expected.requests);
    expect(data.tokens.input).toBe(expected.input);
    expect(data.tokens.output).toBe(expected.output);
    expect(data.costMicrodollars).toBe(expected.cost);
    expect(data.pricedCount).toBe(expected.priced);
    expect(data.unpricedCount).toBe(expected.unpriced);
    expect(context).toMatchObject({ source: r.source, from: r.from.toISOString(), to: r.to.toISOString(), estimate: true });
  }

  async function expectSeriesMatchesRaw(r: Range, bucket: Bucket): Promise<void> {
    const unit = { "1m": "1 minute", "1h": "1 hour", "1d": "1 day" }[bucket];
    const expected = await pool.query<{ bucket: Date; requests: number; input: number }>(
      `SELECT time_bucket(INTERVAL '${unit}', event_time) AS bucket, count(*) AS requests, sum(input_tokens) AS input
       FROM api_requests WHERE source = $1 AND event_time >= $2 AND event_time < $3 GROUP BY 1`,
      [r.source, r.from, r.to],
    );
    const byBucket = new Map(expected.rows.map((row) => [row.bucket.toISOString(), row]));
    const { data } = await getSeries(r, bucket);
    for (const point of data) {
      const row = byBucket.get(point.bucket);
      expect(point.requests, `${bucket} ${point.bucket}`).toBe(row?.requests ?? 0);
      expect(point.tokens.input).toBe(row?.input ?? 0);
    }
    const covered = new Set(data.map((point) => point.bucket));
    for (const key of byBucket.keys()) expect(covered.has(key)).toBe(true);
    expect(data.map((p) => p.bucket)).toEqual([...data.map((p) => p.bucket)].sort());
  }

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool });
    await insertRows(pool, generateRows(42));
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  for (const phase of ["before", "after"] as const) {
    describe(`${phase} the aggregate refresh`, () => {
      beforeAll(async () => {
        if (phase === "after") await refreshAll(pool);
      });

      it("summary equals a direct count of raw rows for fixed and generated ranges", async () => {
        for (const r of ALL_RANGES) await expectSummaryMatchesRaw(r);
      });

      it("series buckets equal grouped raw rows, with empty buckets as zero", async () => {
        for (const r of ALL_RANGES) {
          const span = r.to.getTime() - r.from.getTime();
          if (span <= 6 * HOUR) await expectSeriesMatchesRaw(r, "1m");
          await expectSeriesMatchesRaw(r, "1h");
          await expectSeriesMatchesRaw(r, "1d");
        }
      });

      it("model breakdown and unpriced list add up to the summary", async () => {
        for (const r of ALL_RANGES) {
          const summary = await getSummary(r);
          const models = await getModelBreakdown(r, 500);
          const unpriced = await getUnpricedModels(r, 500);
          expect(models.data.reduce((sum, m) => sum + m.requests, 0)).toBe(summary.data.requests);
          expect(models.data.reduce((sum, m) => sum + m.unpricedCount, 0)).toBe(summary.data.unpricedCount);
          expect(unpriced.data.reduce((sum, m) => sum + m.requests, 0)).toBe(summary.data.unpricedCount);
          expect(models.context.pricedCount).toBe(summary.data.pricedCount);
        }
      });
    });
  }

  it("two adjacent ranges add up to the combined one", async () => {
    const random = seededRandom(99);
    for (let index = 0; index < 15; index += 1) {
      const from = SEED_START + Math.floor(random() * 2 * DAY);
      const middle = from + 1 + Math.floor(random() * 20 * HOUR);
      const to = middle + 1 + Math.floor(random() * 20 * HOUR);
      const left = await getSummary({ source: "demo", from: new Date(from), to: new Date(middle) });
      const right = await getSummary({ source: "demo", from: new Date(middle), to: new Date(to) });
      const whole = await getSummary({ source: "demo", from: new Date(from), to: new Date(to) });
      expect(left.data.requests + right.data.requests).toBe(whole.data.requests);
      expect(left.data.tokens.input + right.data.tokens.input).toBe(whole.data.tokens.input);
      expect(sumCost(left.data.costMicrodollars, right.data.costMicrodollars)).toBe(whole.data.costMicrodollars);
    }
  });

  it("returns only the requested source", async () => {
    const all = new Date(SEED_START);
    const end = new Date(SEED_END);
    const counts = await Promise.all(SOURCES.map((source) => getSummary({ source, from: all, to: end })));
    for (const [index, report] of counts.entries()) {
      expect(report.context.source).toBe(SOURCES[index]);
      expect(report.data.requests).toBe(700);
    }
  });

  it("marks partial buckets and zero-fills empty ones", async () => {
    const { data } = await getSeries(range("2026-01-15T10:30:00Z", "2026-01-15T13:00:00Z"), "1h");

    expect(data.map((p) => [p.bucket, p.partial])).toEqual([
      ["2026-01-15T10:00:00.000Z", true],
      ["2026-01-15T11:00:00.000Z", false],
      ["2026-01-15T12:00:00.000Z", false],
    ]);
    const empty = await getSeries(range("2026-01-20T00:00:00Z", "2026-01-20T00:03:00Z"), "1m");
    expect(empty.data).toHaveLength(3);
    expect(empty.data.every((p) => p.requests === 0 && p.costMicrodollars === null)).toBe(true);
  });

  it("chooses the bucket from the range length", async () => {
    const shortRange = await getSeries(range("2026-01-15T00:00:00Z", "2026-01-15T06:00:00Z"));
    const mediumRange = await getSeries(range("2026-01-15T00:00:00Z", "2026-01-15T06:00:01Z"));
    const longRange = await getSeries(range("2026-01-01T00:00:00Z", "2026-01-15T00:00:01Z"));

    expect(shortRange.data).toHaveLength(360);
    expect(mediumRange.data).toHaveLength(7);
    expect(longRange.data).toHaveLength(15);
  });

  it("rejects a named bucket that would give too many points", () => {
    expect(() => getSeries(range("2026-01-01T00:00:00Z", "2026-01-15T00:00:00Z"), "1m")).toThrow(QueryRangeError);
  });

  it("rejects an out-of-bounds unpriced limit", () => {
    expect(() => getUnpricedModels(range("2026-01-15T00:00:00Z", "2026-01-16T00:00:00Z"), 501)).toThrow(QueryRangeError);
  });

  it("rejects an out-of-bounds model limit", () => {
    expect(() => getModelBreakdown(range("2026-01-15T00:00:00Z", "2026-01-16T00:00:00Z"), 0)).toThrow(QueryRangeError);
  });

  it("reports null cost when nothing is priced and counts unpriced rows", async () => {
    await pool.query(
      `INSERT INTO api_requests (source, event_key, event_time, model, input_tokens, output_tokens, cost_microdollars)
       VALUES ('history', 'unpriced-only-1', '2026-02-01T10:15:00Z', 'claude-mystery', 10, 5, NULL),
              ('history', 'unpriced-only-2', '2026-02-01T10:45:00Z', NULL, 20, 5, NULL)`,
    );
    const r = range("2026-02-01T00:00:00Z", "2026-02-02T00:00:00Z", "history");

    const summary = await getSummary(r);
    const unpriced = await getUnpricedModels(r, 500);
    const oneModel = await getUnpricedModels(r, 1);

    expect(oneModel.data).toHaveLength(1);
    expect(summary.data).toMatchObject({ requests: 2, costMicrodollars: null, pricedCount: 0, unpricedCount: 2 });
    expect(summary.data.tokens.input).toBe(30);
    expect(unpriced.data).toEqual([
      { model: "claude-mystery", requests: 1 },
      { model: null, requests: 1 },
    ]);
  });
});
