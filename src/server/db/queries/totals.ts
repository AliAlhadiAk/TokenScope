import "server-only";
import type { ReportContext } from "@/lib/contracts";

import type { Range, Report, Totals } from "./types";

/** Aggregates every column the report types need. Rows with NULL token counts add nothing. */
export const TOTALS_COLUMNS = `
  coalesce(sum(request_count), 0)::bigint AS requests,
  coalesce(sum(input_tokens), 0)::bigint AS input_tokens,
  coalesce(sum(output_tokens), 0)::bigint AS output_tokens,
  coalesce(sum(cache_read_tokens), 0)::bigint AS cache_read_tokens,
  coalesce(sum(cache_write_tokens), 0)::bigint AS cache_write_tokens,
  (CASE WHEN sum(priced_count) > 0 THEN sum(priced_cost_microdollars) END)::bigint AS cost_microdollars,
  coalesce(sum(priced_count), 0)::bigint AS priced_count,
  coalesce(sum(unpriced_count), 0)::bigint AS unpriced_count`;

/**
 * Rows for one range in aggregate shape: whole hours from the real-time `spend_1h`, and the
 * raw rows at each edge. `spend_1d` is not real-time, so it is never read here.
 * Parameters: see `splitParams`.
 */
export const HOURLY_PIECES = `
  SELECT model, request_count, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
         priced_cost_microdollars, priced_count, unpriced_count
  FROM spend_1h
  WHERE source = $1 AND bucket >= $4 AND bucket < $5
  UNION ALL
  SELECT model, 1::bigint, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
         cost_microdollars, (cost_microdollars IS NOT NULL)::int::bigint, (cost_microdollars IS NULL)::int::bigint
  FROM api_requests
  WHERE source = $1 AND event_time >= $2 AND event_time < $3
  UNION ALL
  SELECT model, 1::bigint, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
         cost_microdollars, (cost_microdollars IS NOT NULL)::int::bigint, (cost_microdollars IS NULL)::int::bigint
  FROM api_requests
  WHERE source = $1 AND event_time >= $6 AND event_time < $7`;

export type TotalsRow = {
  requests: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  cost_microdollars: number | null;
  priced_count: number;
  unpriced_count: number;
};

export function rowToTotals(row: TotalsRow): Totals {
  return {
    requests: row.requests,
    tokens: {
      input: row.input_tokens,
      output: row.output_tokens,
      cacheRead: row.cache_read_tokens,
      cacheWrite: row.cache_write_tokens,
    },
    costMicrodollars: row.cost_microdollars,
    pricedCount: row.priced_count,
    unpricedCount: row.unpriced_count,
  };
}

export function contextFor(range: Range, coverage: { pricedCount: number; unpricedCount: number }): ReportContext {
  return {
    source: range.source,
    from: range.from.toISOString(),
    to: range.to.toISOString(),
    pricedCount: coverage.pricedCount,
    unpricedCount: coverage.unpricedCount,
    estimate: true,
  };
}

export function report<T>(range: Range, coverage: { pricedCount: number; unpricedCount: number }, data: T): Report<T> {
  return { context: contextFor(range, coverage), data };
}
