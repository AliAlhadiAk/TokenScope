import "server-only";
import type { PoolClient } from "pg";

import type { UsageRow } from "@/lib/contracts";

import { totalTokens } from "./rows";

// Replaces the whole stored snapshot, never field by field, so cost and tokens stay consistent.
// event_time is deliberately not assigned: the request keeps its bucket and its chunk.
const UPDATE_LARGER = `
UPDATE api_requests a SET
  session_hash = u.session_hash, model = u.model,
  input_tokens = u.input_tokens, output_tokens = u.output_tokens,
  cache_read_tokens = u.cache_read_tokens, cache_write_tokens = u.cache_write_tokens,
  cache_write_5m_tokens = u.cache_write_5m_tokens, cache_write_1h_tokens = u.cache_write_1h_tokens,
  cost_microdollars = u.cost_microdollars, cost_origin = u.cost_origin, price_version = u.price_version
FROM request_keys k,
  unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::bigint[], $6::bigint[], $7::bigint[],
         $8::bigint[], $9::bigint[], $10::bigint[], $11::bigint[], $12::text[], $13::text[], $14::bigint[])
  AS u(source, event_key, session_hash, model, input_tokens, output_tokens, cache_read_tokens,
       cache_write_tokens, cache_write_5m_tokens, cache_write_1h_tokens, cost_microdollars,
       cost_origin, price_version, total_tokens)
WHERE k.source = u.source AND k.event_key = u.event_key
  AND a.source = u.source AND a.event_key = u.event_key AND a.event_time = k.event_time
  AND coalesce(a.input_tokens, 0) + coalesce(a.output_tokens, 0)
    + coalesce(a.cache_read_tokens, 0) + coalesce(a.cache_write_tokens, 0) < u.total_tokens
RETURNING a.event_time`;

/**
 * Replaces stored rows whose total tokens are smaller than the given snapshot, in one statement.
 * @returns The stored event times of the rows that changed.
 */
export async function updateLarger(client: PoolClient, rows: readonly UsageRow[]): Promise<Date[]> {
  if (rows.length === 0) return [];
  const result = await client.query<{ event_time: Date }>(UPDATE_LARGER, [
    rows.map((row) => row.source),
    rows.map((row) => row.eventKey),
    rows.map((row) => row.sessionHash),
    rows.map((row) => row.model),
    rows.map((row) => row.tokens.input),
    rows.map((row) => row.tokens.output),
    rows.map((row) => row.tokens.cacheRead),
    rows.map((row) => row.tokens.cacheWrite),
    rows.map((row) => row.tokens.cacheWrite5m),
    rows.map((row) => row.tokens.cacheWrite1h),
    rows.map((row) => row.cost.microdollars),
    rows.map((row) => row.cost.origin),
    rows.map((row) => row.cost.priceVersion),
    rows.map(totalTokens),
  ]);
  return result.rows.map((row) => row.event_time);
}
