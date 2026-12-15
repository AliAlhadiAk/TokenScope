import type { Pool } from "pg";

import { SOURCES } from "@/lib/contracts";
import type { Source } from "@/lib/contracts";

export const SEED_START = Date.parse("2026-01-14T00:00:00Z");
export const SEED_END = Date.parse("2026-01-18T00:00:00Z");
const ROWS_PER_SOURCE = 700;
const MODELS = ["claude-test-a", "claude-test-b", "claude-test-c", null] as const;

/** Small deterministic generator (mulberry32) so failures reproduce. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type SeedRow = { source: Source; key: string; at: Date; model: string | null; input: number; output: number; cost: number | null };

export function generateRows(seed: number): SeedRow[] {
  const random = seededRandom(seed);
  const rows: SeedRow[] = [];
  for (const source of SOURCES) {
    for (let index = 0; index < ROWS_PER_SOURCE; index += 1) {
      const priced = random() < 0.7;
      rows.push({
        source,
        key: `${source}-${index}`,
        at: new Date(SEED_START + Math.floor(random() * (SEED_END - SEED_START))),
        model: MODELS[Math.floor(random() * MODELS.length)] ?? null,
        input: Math.floor(random() * 1000),
        output: Math.floor(random() * 500),
        cost: priced ? Math.floor(random() * 10_000) : null,
      });
    }
  }
  return rows;
}

/** Plain SQL insert: the writer does not exist in this step. Cache columns carry derived values so they are exercised. */
export async function insertRows(pool: Pool, rows: SeedRow[]): Promise<void> {
  await pool.query(
    `INSERT INTO api_requests
       (source, event_key, event_time, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_microdollars)
     SELECT * FROM unnest($1::text[], $2::text[], $3::timestamptz[], $4::text[], $5::bigint[], $6::bigint[],
                          $7::bigint[], $8::bigint[], $9::bigint[])`,
    [
      rows.map((r) => r.source),
      rows.map((r) => r.key),
      rows.map((r) => r.at),
      rows.map((r) => r.model),
      rows.map((r) => r.input),
      rows.map((r) => r.output),
      rows.map((r) => r.input % 7),
      rows.map((r) => r.output % 5),
      rows.map((r) => r.cost),
    ],
  );
}

export async function refreshAll(pool: Pool): Promise<void> {
  const from = new Date(SEED_START - 86_400_000).toISOString();
  const to = new Date(SEED_END + 86_400_000).toISOString();
  for (const view of ["spend_1m", "spend_1h", "spend_1d"]) {
    await pool.query(`CALL refresh_continuous_aggregate('${view}', '${from}', '${to}')`);
  }
}
