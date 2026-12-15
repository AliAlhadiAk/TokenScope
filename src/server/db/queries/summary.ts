import "server-only";
import type { PoolClient } from "pg";

import { withReadOnly } from "@/server/db/read";

import { splitParams, splitRange } from "./split";
import { HOURLY_PIECES, TOTALS_COLUMNS, report, rowToTotals } from "./totals";
import type { TotalsRow } from "./totals";
import type { Range, Report, Totals } from "./types";

export const SUMMARY_SQL = `WITH pieces AS (${HOURLY_PIECES})
SELECT ${TOTALS_COLUMNS} FROM pieces`;

/** Totals for a range, read inside the caller's transaction. */
export async function readTotals(client: PoolClient, range: Range): Promise<Totals> {
  const split = await splitRange(client, "1h", range);
  const result = await client.query<TotalsRow>(SUMMARY_SQL, splitParams(range, split));
  const row = result.rows[0];
  if (!row) throw new Error("Summary query returned no row");
  return rowToTotals(row);
}

/**
 * Exact totals for one source and range: whole hours from `spend_1h`, the partial hour at each end from raw rows.
 * @param range Source plus `[from, to)`.
 * @returns Totals with priced/unpriced coverage; `costMicrodollars` is null when nothing is priced.
 */
export function getSummary(range: Range): Promise<Report<Totals>> {
  return withReadOnly(async (client) => {
    const totals = await readTotals(client, range);
    return report(range, totals, totals);
  });
}
