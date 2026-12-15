import type { Pool, QueryResultRow } from "pg";

/** Runs a SELECT and returns typed rows; the caller states the row shape. */
export async function select<T extends QueryResultRow>(pool: Pool, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await pool.query<T>(sql, params)).rows;
}

export type Count = { n: number };
