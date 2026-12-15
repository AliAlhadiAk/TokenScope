import "server-only";
import type { Pool, PoolClient } from "pg";

import type { UsageRow } from "@/lib/contracts";
import { getPool } from "@/server/db/pool";

import { copyRows } from "./copy-rows";
import { collapseRows, rowKey } from "./rows";
import { updateLarger } from "./update-rows";

export const MAX_BATCH_ROWS = 5_000;

export type WriteMode =
  /** live, history, demo: a known key is ignored. */
  | "first-wins"
  /** claude-local: a later, larger snapshot replaces the stored one. */
  | "keep-largest";

export type WriteResult = { inserted: number; updated: number; unchanged: number };

export type WriteOptions = {
  /** Defaults to the shared pool. Tests pass their own. */
  pool?: Pool;
};

const CLAIM_KEYS = `
INSERT INTO request_keys (source, event_key, event_time)
SELECT * FROM unnest($1::text[], $2::text[], $3::timestamptz[])
ON CONFLICT DO NOTHING
RETURNING source, event_key`;

const RECORD_PENDING = "INSERT INTO pending_refreshes (from_time, to_time) VALUES ($1, $2)";

async function claimKeys(client: PoolClient, rows: readonly UsageRow[]): Promise<Set<string>> {
  const result = await client.query<{ source: string; event_key: string }>(CLAIM_KEYS, [
    rows.map((row) => row.source),
    rows.map((row) => row.eventKey),
    rows.map((row) => row.eventTime.toISOString()),
  ]);
  return new Set(result.rows.map((row) => `${row.source}\u0000${row.event_key}`));
}

async function recordPending(client: PoolClient, changed: readonly Date[]): Promise<void> {
  if (changed.length === 0) return;
  const times = changed.map((time) => time.getTime());
  // to_time is exclusive, so the latest change needs one more millisecond to be inside the range.
  await client.query(RECORD_PENDING, [
    new Date(Math.min(...times)).toISOString(),
    new Date(Math.max(...times) + 1).toISOString(),
  ]);
}

async function writeBatch(client: PoolClient, rows: readonly UsageRow[], mode: WriteMode): Promise<WriteResult> {
  const claimedKeys = await claimKeys(client, rows);
  const claimed = rows.filter((row) => claimedKeys.has(rowKey(row)));
  const known = rows.filter((row) => !claimedKeys.has(rowKey(row)));

  await copyRows(client, claimed);
  const replaced = mode === "keep-largest" ? await updateLarger(client, known) : [];
  await recordPending(client, [...claimed.map((row) => row.eventTime), ...replaced]);

  return {
    inserted: claimed.length,
    updated: replaced.length,
    unchanged: known.length - replaced.length,
  };
}

async function inTransaction(pool: Pool, run: (client: PoolClient) => Promise<WriteResult>): Promise<WriteResult> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/**
 * Stores usage rows exactly once per `(source, event_key)`, however often a batch is retried or replayed.
 * Batches above `MAX_BATCH_ROWS` are split; each part commits on its own.
 * Records one pending refresh range per committed part, for `refreshPending`.
 * @param rows Rows of any sources. Repeated keys in one call collapse before writing.
 * @param mode `first-wins` ignores known keys; `keep-largest` replaces a stored snapshot with a larger one.
 * @param options Optional pool override.
 * @returns How many rows were inserted, replaced by a larger snapshot, or left unchanged.
 * @throws The database error of a failing part; earlier parts stay committed, and a retry is safe.
 */
export async function writeUsage(
  rows: readonly UsageRow[],
  mode: WriteMode,
  options: WriteOptions = {},
): Promise<WriteResult> {
  const pool = options.pool ?? getPool();
  const collapsed = collapseRows(rows, mode);
  const total: WriteResult = { inserted: 0, updated: 0, unchanged: rows.length - collapsed.length };

  for (let start = 0; start < collapsed.length; start += MAX_BATCH_ROWS) {
    const part = collapsed.slice(start, start + MAX_BATCH_ROWS);
    const result = await inTransaction(pool, (client) => writeBatch(client, part, mode));
    total.inserted += result.inserted;
    total.updated += result.updated;
    total.unchanged += result.unchanged;
  }
  return total;
}
