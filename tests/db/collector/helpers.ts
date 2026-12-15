import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";

import { migrate } from "@/server/db/migrate";
import { scanOnce } from "@/server/ingestion/collector";
import type { ScanResult } from "@/server/ingestion/collector";

import { openTestDatabase } from "@/../tests/harness/test-pool";

export const NOW = new Date("2026-02-01T00:00:00.000Z");

export type StoredRow = {
  event_key: string;
  source: string;
  model: string | null;
  input_tokens: number;
  output_tokens: number;
  cost_microdollars: number | null;
  cost_origin: string | null;
};

export type Harness = {
  pool: Pool;
  root: string;
  scan: () => Promise<ScanResult>;
  rows: () => Promise<StoredRow[]>;
  requestCount: () => Promise<number>;
  close: () => Promise<void>;
};

/** A fresh database and an empty temporary root; `fixture` is copied into the root when given. */
export async function openHarness(fixture?: string): Promise<Harness> {
  const database = await openTestDatabase();
  await migrate({ pool: database.pool });
  const root = await mkdtemp(join(tmpdir(), "tokenscope-collector-"));
  if (fixture) await cp(fixture, root, { recursive: true });
  const pool = database.pool;
  return {
    pool,
    root,
    scan: () => scanOnce(root, { pool, now: NOW }),
    rows: async () =>
      (
        await pool.query<StoredRow>(
          `SELECT event_key, source, model, input_tokens, output_tokens, cost_microdollars, cost_origin
           FROM api_requests ORDER BY event_time, event_key`,
        )
      ).rows,
    requestCount: async () =>
      (await pool.query<{ n: number }>("SELECT count(*)::bigint AS n FROM api_requests")).rows[0]?.n ?? 0,
    close: async () => {
      await database.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
