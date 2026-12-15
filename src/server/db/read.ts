import "server-only";
import type { PoolClient } from "pg";

import { getPool } from "@/server/db/pool";

/**
 * Runs `run` in a read-only transaction as the `tokenscope_reader` role with a 5-second statement timeout.
 * REPEATABLE READ gives every statement in one call the same snapshot, so a report's data and coverage agree while ingest commits.
 * The session time zone is UTC so bucket arithmetic never depends on server settings.
 * The role has SELECT only, so a write fails even if the transaction mode were dropped.
 * @throws The error from `run` (a timeout surfaces as SQLSTATE 57014), after the rollback.
 */
export async function withReadOnly<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN READ ONLY ISOLATION LEVEL REPEATABLE READ");
    await client.query("SET LOCAL TIME ZONE 'UTC'");
    await client.query("SET LOCAL ROLE tokenscope_reader");
    await client.query("SET LOCAL statement_timeout = '5s'");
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
