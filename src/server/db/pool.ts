import "server-only";
import pg from "pg";
import type { PoolClient, PoolConfig } from "pg";

import { getEnv } from "@/server/env";
import { log } from "@/server/log";

const POOL_MAX_CONNECTIONS = 10;
const WRITE_STATEMENT_TIMEOUT_MS = 30_000;
const CONNECTION_TIMEOUT_MS = 10_000;
const PG_INT8_OID = 20;
const PG_NUMERIC_OID = 1700;

/**
 * Parses a Postgres int8 or numeric text value to a number.
 * @throws Error when the value is not finite or exceeds the safe-integer range, because rounding money or counts silently is worse than failing.
 */
export function parseSafeNumber(text: string): number {
  const value = Number(text);
  if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER) {
    throw new Error("Database number outside the safe integer range");
  }
  return value;
}

const textParserFor = pg.types.getTypeParser as (oid: number, format: "text") => (value: string) => unknown;

const typeParsers = {
  getTypeParser(oid: number): (value: string) => unknown {
    if (oid === PG_INT8_OID || oid === PG_NUMERIC_OID) return parseSafeNumber;
    return textParserFor(oid, "text");
  },
};

/** Builds a bounded pool. Exported for migrations and tests that target a specific database. */
export function createPool(connectionString: string, overrides: PoolConfig = {}): pg.Pool {
  const created = new pg.Pool({
    connectionString,
    max: POOL_MAX_CONNECTIONS,
    statement_timeout: WRITE_STATEMENT_TIMEOUT_MS,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    types: typeParsers,
    ...overrides,
  });
  created.on("error", (error: Error & { code?: string }) => {
    // An idle client error must not crash the process; only the short code is logged.
    log.error("db.pool_error", { errorCode: typeof error.code === "string" ? error.code : "unknown" });
  });
  return created;
}

let pool: pg.Pool | undefined;

/** @returns The process-wide pool for `DATABASE_URL`. */
export function getPool(): pg.Pool {
  pool ??= createPool(getEnv().DATABASE_URL);
  return pool;
}

/**
 * Runs `run` inside one transaction, committing on success and rolling back on any error.
 * @throws The error from `run`, after the rollback.
 */
export async function withTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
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

/** Ends the shared pool. Safe to call when none was opened. */
export async function closePool(): Promise<void> {
  const current = pool;
  pool = undefined;
  await current?.end();
}
