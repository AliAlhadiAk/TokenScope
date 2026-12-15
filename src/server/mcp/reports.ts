import "server-only";

import { withReadOnly } from "@/server/db/read";
import { splitParams, splitRange } from "@/server/db/queries/split";
import { readTotals } from "@/server/db/queries/summary";
import { report } from "@/server/db/queries/totals";
import type { Range, Report, SeriesPoint } from "@/server/db/queries/types";

import { MAX_ROWS, MIN_SPIKE_BUCKETS } from "./inputs";

export type Spike = { bucket: string; costMicrodollars: number; pricedCount: number; partial: boolean; ratio: number };

export type SpikeResult = {
  medianCostMicrodollars: number | null;
  nonemptyBuckets: number;
  threshold: number;
  spikes: Spike[];
  /** Set when no spikes can be computed. */
  reason: string | null;
};

/** Median of a non-empty list; the mean of the middle two when the count is even. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  const high = sorted[mid] ?? 0;
  return sorted.length % 2 === 1 ? high : ((sorted[mid - 1] ?? 0) + high) / 2;
}

/** Buckets whose priced cost exceeds `threshold` times the median of buckets that have priced cost. */
export function findSpikes(points: readonly SeriesPoint[], threshold: number): SpikeResult {
  const priced: { point: SeriesPoint; cost: number }[] = [];
  for (const point of points) {
    if (point.costMicrodollars !== null && point.pricedCount > 0) priced.push({ point, cost: point.costMicrodollars });
  }
  if (priced.length < MIN_SPIKE_BUCKETS) {
    return {
      medianCostMicrodollars: null,
      nonemptyBuckets: priced.length,
      threshold,
      spikes: [],
      reason: `Needs at least ${MIN_SPIKE_BUCKETS} buckets with priced cost; found ${priced.length}.`,
    };
  }
  const mid = median(priced.map((entry) => entry.cost));
  const spikes = priced
    .filter((entry) => entry.cost > threshold * mid)
    .map(({ point, cost }) => ({
      bucket: point.bucket,
      costMicrodollars: cost,
      pricedCount: point.pricedCount,
      partial: point.partial,
      ratio: mid > 0 ? Math.round((cost / mid) * 100) / 100 : 0,
    }))
    .sort((a, b) => b.costMicrodollars - a.costMicrodollars)
    .slice(0, MAX_ROWS);
  return { medianCostMicrodollars: Math.round(mid), nonemptyBuckets: priced.length, threshold, spikes, reason: null };
}

const HOUR_PIECES = `
  SELECT bucket AS slot, request_count AS n, priced_cost_microdollars AS cost, priced_count AS priced
  FROM spend_1h WHERE source = $1 AND bucket >= $4 AND bucket < $5
  UNION ALL
  SELECT event_time, 1::bigint, cost_microdollars, (cost_microdollars IS NOT NULL)::int::bigint
  FROM api_requests WHERE source = $1 AND event_time >= $2 AND event_time < $3
  UNION ALL
  SELECT event_time, 1::bigint, cost_microdollars, (cost_microdollars IS NOT NULL)::int::bigint
  FROM api_requests WHERE source = $1 AND event_time >= $6 AND event_time < $7`;

export const BUSIEST_HOURS_SQL = `WITH pieces AS (${HOUR_PIECES})
SELECT extract(hour FROM slot)::int AS hour_utc,
  sum(n)::bigint AS requests,
  (CASE WHEN sum(priced) > 0 THEN sum(cost) END)::bigint AS cost_microdollars
FROM pieces GROUP BY 1 ORDER BY requests DESC, hour_utc ASC`;

export type HourRow = { hourUtc: number; requests: number; costMicrodollars: number | null };

/** Requests and priced cost by UTC hour of day over the range, busiest first. Source is one value. */
export function getBusiestHours(range: Range): Promise<Report<HourRow[]>> {
  return withReadOnly(async (client) => {
    const split = await splitRange(client, "1h", range);
    const result = await client.query<{ hour_utc: number; requests: number; cost_microdollars: number | null }>(
      BUSIEST_HOURS_SQL,
      splitParams(range, split),
    );
    const totals = await readTotals(client, range);
    const rows = result.rows.map((row) => ({
      hourUtc: row.hour_utc,
      requests: row.requests,
      costMicrodollars: row.cost_microdollars,
    }));
    return report(range, totals, rows);
  });
}
