import "server-only";

import { withReadOnly } from "@/server/db/read";

import { splitParams, splitRange } from "./split";
import { readTotals } from "./summary";
import { HOURLY_PIECES, TOTALS_COLUMNS, report, rowToTotals } from "./totals";
import type { TotalsRow } from "./totals";
import { QueryRangeError } from "./types";
import type { ModelTotals, Range, Report } from "./types";

export const MAX_MODEL_LIMIT = 500;

export const MODELS_SQL = `WITH pieces AS (${HOURLY_PIECES})
SELECT model, ${TOTALS_COLUMNS} FROM pieces
GROUP BY model
ORDER BY requests DESC, model ASC NULLS LAST
LIMIT $8`;

export const UNPRICED_SQL = `WITH pieces AS (${HOURLY_PIECES})
SELECT model, sum(unpriced_count)::bigint AS requests FROM pieces
GROUP BY model
HAVING sum(unpriced_count) > 0
ORDER BY requests DESC, model ASC NULLS LAST
LIMIT $8`;

/**
 * Per-model totals, largest request count first. Context coverage covers the whole range, not only the rows returned.
 * @param limit Integer from 1 to `MAX_MODEL_LIMIT`.
 * @throws QueryRangeError when `limit` is out of bounds.
 */
function assertLimit(limit: number): void {
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_MODEL_LIMIT) {
    throw new QueryRangeError(`limit must be an integer from 1 to ${MAX_MODEL_LIMIT}`);
  }
}

export function getModelBreakdown(range: Range, limit: number): Promise<Report<ModelTotals[]>> {
  assertLimit(limit);
  return withReadOnly(async (client) => {
    const split = await splitRange(client, "1h", range);
    const result = await client.query<TotalsRow & { model: string | null }>(MODELS_SQL, [
      ...splitParams(range, split),
      limit,
    ]);
    const totals = await readTotals(client, range);
    const data = result.rows.map((row) => ({ model: row.model, ...rowToTotals(row) }));
    return report(range, totals, data);
  });
}

/**
 * Models that have unpriced requests in the range, with how many, most first. A null model means the record named none.
 * @param limit Integer from 1 to `MAX_MODEL_LIMIT`.
 * @throws QueryRangeError when `limit` is out of bounds.
 */
export function getUnpricedModels(
  range: Range,
  limit: number,
): Promise<Report<{ model: string | null; requests: number }[]>> {
  assertLimit(limit);
  return withReadOnly(async (client) => {
    const split = await splitRange(client, "1h", range);
    const result = await client.query<{ model: string | null; requests: number }>(
      UNPRICED_SQL,
      [...splitParams(range, split), limit],
    );
    const totals = await readTotals(client, range);
    return report(range, totals, result.rows);
  });
}
