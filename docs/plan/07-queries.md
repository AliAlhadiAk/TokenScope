# 07 Queries

## Goal

The dashboard and MCP read the same small set of functions, and each returns exact numbers for exactly the requested range.

## Contracts

```ts
// src/server/db/queries/*.ts: each opens withReadOnly itself and requires a source
export type Range = { source: Source; from: Date; to: Date };          // from inclusive, to exclusive
export type Totals = {
  requests: number; tokens: TokenTotals; costMicrodollars: number | null;
  pricedCount: number; unpricedCount: number;
};
export type Report<T> = { context: ReportContext; data: T };

export function getSummary(range: Range): Promise<Report<Totals>>;
export function getSeries(range: Range, bucket?: Bucket): Promise<Report<SeriesPoint[]>>;  // Totals, bucket start, partial flag
export function getModelBreakdown(range: Range, limit: number): Promise<Report<ModelTotals[]>>;
export function getUnpricedModels(range: Range): Promise<Report<{ model: string | null; requests: number }[]>>;
```

`TokenTotals` has input, output, cache read, and cache write. `costMicrodollars` is `null` when nothing in the range is priced.

## Tasks

1. **Exact ranges.** Summary and breakdown read whole hours from `spend_1h`, and the partial hour at each end from raw rows. A range inside one hour reads raw rows only.
2. **Series buckets.** Up to 6 hours uses `1m`, up to 14 days `1h`, longer `1d`. Whole buckets come from the matching view, and partial ones from raw rows with `partial: true`. Empty buckets are returned as zero requests. A caller that names a bucket gets an error if it would give more than 1,500 points.
3. One static SQL statement per bucket, picked from a constant map. Nothing is built from strings.
4. Routes `GET /api/summary`, `/api/series`, and `/api/models`, with `source`, `from`, and `to` required. A missing source is a 400. Send `Cache-Control: no-store`.
5. Update the endpoint table in `.claude/rules/api-routes.md`.

## Tests

- For ranges that start and end off the hour, sit inside one bucket, cross midnight UTC, or touch on a boundary, the result equals a direct count of raw rows. Generate the ranges from a fixed seed.
- Two adjacent ranges add up to the combined one.
- Rows in all four sources: each query returns only its own.
- Mixed priced and unpriced rows give correct coverage. An all-unpriced range has a `null` cost.
- Routes: missing source, reversed range, range over the maximum, unknown parameter.

## Done when

- The generated-range test passes before and after an aggregate refresh.
- `EXPLAIN` for a one-year summary shows `spend_1h` and only the two edge chunks.

## Out of scope

Spike detection and other MCP-only reports (09), and any UI.

## Change after step 02 (decided on main)

`spend_1d` is not real-time (verified in step 02, recorded in `docs/TECH-REFERENCE.md`). Read whole hours from `spend_1h` as planned, and do not use `spend_1d` for any range that may include unrefreshed buckets. If a query uses `spend_1d` at all, it covers only whole days that are fully refreshed, and the rest comes from `spend_1h` and raw rows.

## Changes after review (decided on main)

- Step 07 also owns `src/server/db/read.ts` and `tests/db/schema/read.test.ts`.
- **One snapshot per report.** `withReadOnly` starts `BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ`, so the data and the coverage in `context` come from the same snapshot even when live ingest commits between statements. Add `SET LOCAL TIME ZONE 'UTC'` in the same place. Test both in `read.test.ts` (a row committed by another connection between two reads in one call is not seen by the second read; `current_setting('TimeZone')` is `UTC`).
- **EXPLAIN test.** Resolve chunk and hypertable names from the catalog by name instead of hard-coded ids, and assert that `spend_1d` is absent from the plan.
- **Mixed state test.** Refresh a prefix, then insert new rows after the watermark and late rows inside a refreshed hour, and compare summary and series (counts, tokens, cost, coverage) with the raw-row oracle.
- **Bounds.** `getUnpricedModels` takes the same bounded `limit` as the breakdown.
