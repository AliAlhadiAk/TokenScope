import "server-only";
import type { Pool, PoolClient } from "pg";

import { getPool } from "@/server/db/pool";

// Fixed statements: CALL cannot take the view name as a parameter, so each view has its own.
// Order matters: spend_1d is built on spend_1h.
const AGGREGATES = [
  { width: "1 minute", refresh: "CALL refresh_continuous_aggregate('spend_1m', $1::timestamptz, $2::timestamptz)" },
  { width: "1 hour", refresh: "CALL refresh_continuous_aggregate('spend_1h', $1::timestamptz, $2::timestamptz)" },
  { width: "1 day", refresh: "CALL refresh_continuous_aggregate('spend_1d', $1::timestamptz, $2::timestamptz)" },
] as const;

// Arbitrary but stable key so two refreshers never run the same aggregates at once.
const REFRESH_LOCK_KEY = 7_405_117;

type Range = { from: Date; to: Date };

export type RefreshOptions = { pool?: Pool };

async function readPending(client: PoolClient): Promise<{ ids: string[]; ranges: Range[] }> {
  const result = await client.query<{ id: string; from_time: Date; to_time: Date }>(
    "SELECT id::text, from_time, to_time FROM pending_refreshes ORDER BY from_time",
  );
  return {
    ids: result.rows.map((row) => row.id),
    ranges: result.rows.map((row) => ({ from: row.from_time, to: row.to_time })),
  };
}

function mergeOverlapping(ranges: readonly Range[]): Range[] {
  const merged: Range[] = [];
  for (const range of [...ranges].sort((a, b) => a.from.getTime() - b.from.getTime())) {
    const last = merged.at(-1);
    if (last && range.from.getTime() <= last.to.getTime()) {
      if (range.to.getTime() > last.to.getTime()) last.to = range.to;
    } else {
      merged.push({ from: range.from, to: range.to });
    }
  }
  return merged;
}

/**
 * Widens a range to whole buckets and ends it at the start of the current bucket: refreshing an
 * unfinished bucket would move the watermark past it and hide rows written to it afterwards.
 */
async function widen(client: PoolClient, width: string, range: Range, now: Date): Promise<Range | null> {
  const result = await client.query<{ from_bucket: Date; to_bucket: Date }>(
    `SELECT time_bucket($1::interval, $2::timestamptz) AS from_bucket,
            LEAST(
              time_bucket($1::interval, $3::timestamptz)
                + CASE WHEN time_bucket($1::interval, $3::timestamptz) < $3::timestamptz THEN $1::interval ELSE '0'::interval END,
              time_bucket($1::interval, $4::timestamptz)
            ) AS to_bucket`,
    [width, range.from.toISOString(), range.to.toISOString(), now.toISOString()],
  );
  const row = result.rows[0];
  if (!row || row.to_bucket.getTime() <= row.from_bucket.getTime()) return null;
  return { from: row.from_bucket, to: row.to_bucket };
}

async function refreshView(client: PoolClient, statement: string, window: Range): Promise<void> {
  await client.query(statement, [window.from.toISOString(), window.to.toISOString()]);
}

async function refreshAll(client: PoolClient, pending: readonly Range[], now: Date): Promise<void> {
  for (const { refresh, width } of AGGREGATES) {
    const widened: Range[] = [];
    for (const range of pending) {
      const bounds = await widen(client, width, range, now);
      if (bounds) widened.push(bounds);
    }
    for (const window of mergeOverlapping(widened)) await refreshView(client, refresh, window);
  }
}

export type RefreshResult = { refreshed: boolean; reason?: "nothing-pending" | "lock-held" };

// Ranges that reach into the current day are replaced by one range per UTC day, trimmed to the
// current day: their tail is in an open bucket of at least spend_1d. One statement, so the swap is
// atomic, and only the ids that were read are touched. Re-refreshing a kept range is idempotent.
const CONSUME_PENDING = `
WITH day AS (SELECT time_bucket('1 day', $2::timestamptz) AS start),
read AS (DELETE FROM pending_refreshes WHERE id = ANY($1::bigint[]) RETURNING from_time, to_time)
INSERT INTO pending_refreshes (from_time, to_time)
SELECT min(GREATEST(from_time, day.start)), max(to_time)
FROM read, day
WHERE to_time > day.start
GROUP BY time_bucket('1 day', GREATEST(from_time, day.start))`;

/**
 * Refreshes `spend_1m`, `spend_1h` and `spend_1d` over the pending ranges. Each view is refreshed
 * only up to the start of its current bucket, because refreshing an unfinished bucket moves the
 * watermark past it and hides rows written to it later. Whatever lies in the current day stays
 * pending, merged into one range per day, so the open buckets of every view are refreshed once they close.
 * Only ranges that were read are touched; ranges written during the refresh are untouched.
 * Runs on a plain pool connection because a refresh cannot run in a transaction.
 * @param now The instant that defines the current, unfinished buckets.
 * @returns `refreshed: false` with a reason when nothing was pending or another refresh holds the lock.
 * @throws The database error of a failing refresh; the ranges stay pending for a retry.
 */
export async function refreshPending(now: Date, options: RefreshOptions = {}): Promise<RefreshResult> {
  const client = await (options.pool ?? getPool()).connect();
  let poisoned = false;
  try {
    const lock = await client.query<{ locked: boolean }>("SELECT pg_try_advisory_lock($1) AS locked", [REFRESH_LOCK_KEY]);
    if (!lock.rows[0]?.locked) return { refreshed: false, reason: "lock-held" };
    try {
      const { ids, ranges } = await readPending(client);
      if (ids.length === 0) return { refreshed: false, reason: "nothing-pending" };
      await client.query("SET statement_timeout = 0");
      await refreshAll(client, mergeOverlapping(ranges), now);
      await client.query(CONSUME_PENDING, [ids, now.toISOString()]);
      return { refreshed: true };
    } finally {
      // A client that still holds the lock or the unlimited timeout must not return to the pool.
      try {
        await client.query("RESET statement_timeout");
        await client.query("SELECT pg_advisory_unlock($1)", [REFRESH_LOCK_KEY]);
      } catch {
        poisoned = true;
      }
    }
  } finally {
    client.release(poisoned);
  }
}
