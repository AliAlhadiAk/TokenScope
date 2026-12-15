# 05 Writer

## Goal

All sources store usage through one function that cannot double-count, whatever is retried, replayed, or repeated.

## Contracts

```ts
// src/server/db/writer/usage.ts
export type WriteMode =
  | "first-wins"      // live, history, demo: a known key is ignored
  | "keep-largest";   // claude-local: a later, larger snapshot replaces the stored one

export function writeUsage(rows: readonly UsageRow[], mode: WriteMode): Promise<{
  inserted: number; updated: number; unchanged: number;
}>;

// src/server/db/writer/refresh.ts
export function refreshPending(now: Date): Promise<{ refreshed: boolean }>;
```

**Snapshots are replaced whole.** The snapshot with the most total tokens wins, and a tie keeps the stored one. Mixing the largest value of each field from two snapshots would leave a cost that matches neither. The stored `event_time` never changes, so a request stays in its bucket and its chunk.

## Tasks

1. **Encoder** in `src/server/db/copy/`: binary format for `text`, `int8`, `timestamptz`, and `NULL`. Split milliseconds into microseconds since 2000-01-01 with `BigInt`.
2. **Transaction.** Collapse repeated keys within the batch, claim keys in `request_keys` with `ON CONFLICT DO NOTHING RETURNING`, `COPY` the claimed rows, update larger snapshots in one statement from `unnest` arrays, and insert one `pending_refreshes` row covering every changed `event_time`. Commit once.
3. Batches above `MAX_BATCH_ROWS` (5,000) are split, each with its own transaction.
4. **Refresh.** Read the pending ranges, widen them to whole buckets, and refresh `spend_1m`, `spend_1h`, `spend_1d` in that order. Then delete only the ranges that were read. End each range at the start of the current bucket: refreshing an unfinished bucket moves the watermark past it, and later rows in that bucket would be missing until the next refresh.
5. `refresh_continuous_aggregate` cannot run in a transaction, so it uses a plain pool connection.

## Tests

- Encoder: exact bytes for each type, including `NULL`, negative and 64-bit values, a date before 2000, and non-ASCII text.
- Writing the same batch twice inserts nothing the second time, in both modes.
- `keep-largest` handles snapshots that grow, shrink, tie, and arrive together in one batch. `first-wins` ignores a larger one.
- A failure after the key claim leaves no keys, rows, or pending range. The retry then succeeds.
- Two concurrent writes of the same keys store each row once.
- After a backfill and refresh, each aggregate equals the raw totals per source, also when a snapshot was replaced after an earlier refresh.
- A row written into the current bucket after a refresh is still counted.

## Done when

- The tests above pass against the real database.
- 50,000 rows are written in one test without memory growing with the total.

## Out of scope

Parsing, pricing, and scheduling the refresh.

## Change after step 02 (decided on main)

Step 02 verified on TimescaleDB 2.32.3 that `spend_1m` and `spend_1h` include rows written after a refresh, but `spend_1d` does not: it returns nothing for them until it is refreshed. So "a row written into the current bucket after a refresh is still counted" holds for `spend_1m` and `spend_1h` only. Do not test it against `spend_1d`, and refresh `spend_1d` after every write batch as task 4 already says.
