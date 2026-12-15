import "server-only";
import type { PoolClient } from "pg";

import type { Range } from "./types";

/**
 * Fixed units the queries bucket by. The strings are SQL literals chosen from this map,
 * never from request input. `step` is hours, not days, so session time zone cannot change it.
 */
export const UNITS = {
  "1m": { unit: "1 minute", step: "1 minute", ms: 60_000 },
  "1h": { unit: "1 hour", step: "1 hour", ms: 3_600_000 },
  "1d": { unit: "1 day", step: "24 hours", ms: 86_400_000 },
} as const;

export type UnitKey = keyof typeof UNITS;

/** The range cut into a raw left edge, whole buckets from a view, and a raw right edge. */
export type Split = { leftEnd: Date; wholeFrom: Date; wholeTo: Date; rightStart: Date };

function boundsSql(key: UnitKey): string {
  const { unit, step } = UNITS[key];
  return `SELECT
    CASE WHEN time_bucket(INTERVAL '${unit}', $1::timestamptz) = $1::timestamptz
      THEN $1::timestamptz
      ELSE time_bucket(INTERVAL '${unit}', $1::timestamptz) + INTERVAL '${step}' END AS first_whole,
    time_bucket(INTERVAL '${unit}', $2::timestamptz) AS end_whole`;
}

const BOUNDS_SQL = { "1m": boundsSql("1m"), "1h": boundsSql("1h"), "1d": boundsSql("1d") } as const;

/**
 * Finds the whole buckets inside the range using SQL's own `time_bucket`, so edges match the views exactly.
 * With no whole bucket the left edge is the entire range and the right edge is empty.
 */
export async function splitRange(client: PoolClient, key: UnitKey, range: Range): Promise<Split> {
  const result = await client.query<{ first_whole: Date; end_whole: Date }>(BOUNDS_SQL[key], [range.from, range.to]);
  const row = result.rows[0];
  if (!row) throw new Error("Bucket bounds query returned no row");
  if (row.first_whole < row.end_whole) {
    return { leftEnd: row.first_whole, wholeFrom: row.first_whole, wholeTo: row.end_whole, rightStart: row.end_whole };
  }
  return { leftEnd: range.to, wholeFrom: range.to, wholeTo: range.to, rightStart: range.to };
}

/** Parameters $1..$7 shared by every query: source, from, leftEnd, wholeFrom, wholeTo, rightStart, to. */
export function splitParams(range: Range, split: Split): [string, Date, Date, Date, Date, Date, Date] {
  return [range.source, range.from, split.leftEnd, split.wholeFrom, split.wholeTo, split.rightStart, range.to];
}
