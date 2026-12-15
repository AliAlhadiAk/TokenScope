import "server-only";

import { withReadOnly } from "@/server/db/read";

import { UNITS, splitParams, splitRange } from "./split";
import type { UnitKey } from "./split";
import { TOTALS_COLUMNS, report, rowToTotals } from "./totals";
import type { TotalsRow } from "./totals";
import { QueryRangeError } from "./types";
import type { Bucket, Range, Report, SeriesPoint } from "./types";

export const MAX_SERIES_POINTS = 1500;
const SHORT_RANGE_MS = 6 * UNITS["1h"].ms;
const MEDIUM_RANGE_MS = 14 * UNITS["1d"].ms;

/** `spend_1d` is not real-time, so day buckets are rolled up from the real-time `spend_1h` instead. */
const VIEW_FOR: Record<Bucket, "spend_1m" | "spend_1h"> = { "1m": "spend_1m", "1h": "spend_1h", "1d": "spend_1h" };

const AGGREGATE_COLUMNS = `model, request_count, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
         priced_cost_microdollars, priced_count, unpriced_count`;
const RAW_COLUMNS = `model, 1::bigint, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
         cost_microdollars, (cost_microdollars IS NOT NULL)::int::bigint, (cost_microdollars IS NULL)::int::bigint`;

/** Built once from the fixed unit map and view names above; no request input reaches the text. */
function seriesSql(bucket: Bucket): string {
  const { unit, step } = UNITS[bucket];
  const view = VIEW_FOR[bucket];
  return `WITH pieces AS (
  SELECT time_bucket(INTERVAL '${unit}', bucket) AS slot, ${AGGREGATE_COLUMNS}
  FROM ${view} WHERE source = $1 AND bucket >= $4 AND bucket < $5
  UNION ALL
  SELECT time_bucket(INTERVAL '${unit}', event_time), ${RAW_COLUMNS}
  FROM api_requests WHERE source = $1 AND event_time >= $2 AND event_time < $3
  UNION ALL
  SELECT time_bucket(INTERVAL '${unit}', event_time), ${RAW_COLUMNS}
  FROM api_requests WHERE source = $1 AND event_time >= $6 AND event_time < $7
), grouped AS (
  SELECT slot, ${TOTALS_COLUMNS} FROM pieces GROUP BY slot
), slots AS (
  SELECT generate_series(
    time_bucket(INTERVAL '${unit}', $2::timestamptz),
    time_bucket(INTERVAL '${unit}', $7::timestamptz - INTERVAL '1 microsecond'),
    INTERVAL '${step}') AS slot
)
SELECT s.slot AS bucket,
  coalesce(g.requests, 0)::bigint AS requests,
  coalesce(g.input_tokens, 0)::bigint AS input_tokens,
  coalesce(g.output_tokens, 0)::bigint AS output_tokens,
  coalesce(g.cache_read_tokens, 0)::bigint AS cache_read_tokens,
  coalesce(g.cache_write_tokens, 0)::bigint AS cache_write_tokens,
  g.cost_microdollars,
  coalesce(g.priced_count, 0)::bigint AS priced_count,
  coalesce(g.unpriced_count, 0)::bigint AS unpriced_count,
  NOT (s.slot >= $4 AND s.slot < $5) AS partial
FROM slots s LEFT JOIN grouped g ON g.slot = s.slot
ORDER BY s.slot`;
}

export const SERIES_SQL: Record<Bucket, string> = {
  "1m": seriesSql("1m"),
  "1h": seriesSql("1h"),
  "1d": seriesSql("1d"),
};

/** Picks the bucket for a range: up to 6 hours `1m`, up to 14 days `1h`, longer `1d`. */
export function defaultBucket(range: Range): Bucket {
  const span = range.to.getTime() - range.from.getTime();
  if (span <= SHORT_RANGE_MS) return "1m";
  return span <= MEDIUM_RANGE_MS ? "1h" : "1d";
}

/** Buckets are epoch-aligned UTC instants, so the count is plain integer division. */
export function pointCount(range: Range, bucket: Bucket): number {
  const size = UNITS[bucket].ms;
  const last = Math.floor((range.to.getTime() - 1) / size);
  return last - Math.floor(range.from.getTime() / size) + 1;
}

/**
 * Totals per bucket with empty buckets as zero. Whole buckets come from the matching real-time view
 * and the partial bucket at each end from raw rows, flagged `partial`.
 * @param bucket Optional; chosen from the range length when omitted.
 * @throws QueryRangeError when a named bucket would give more than `MAX_SERIES_POINTS` points.
 */
export function getSeries(range: Range, bucket?: Bucket): Promise<Report<SeriesPoint[]>> {
  const chosen = bucket ?? defaultBucket(range);
  if (bucket !== undefined && pointCount(range, chosen) > MAX_SERIES_POINTS) {
    throw new QueryRangeError(`bucket ${chosen} would give more than ${MAX_SERIES_POINTS} points`);
  }
  const key: UnitKey = chosen;
  return withReadOnly(async (client) => {
    const split = await splitRange(client, key, range);
    const result = await client.query<TotalsRow & { bucket: Date; partial: boolean }>(
      SERIES_SQL[chosen],
      splitParams(range, split),
    );
    const data = result.rows.map((row) => ({
      bucket: row.bucket.toISOString(),
      partial: row.partial,
      ...rowToTotals(row),
    }));
    const coverage = data.reduce(
      (sum, point) => ({
        pricedCount: sum.pricedCount + point.pricedCount,
        unpricedCount: sum.unpricedCount + point.unpricedCount,
      }),
      { pricedCount: 0, unpricedCount: 0 },
    );
    return report(range, coverage, data);
  });
}
