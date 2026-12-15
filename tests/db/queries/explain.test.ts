import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { withReadOnly } from "@/server/db/read";
import { splitParams, splitRange } from "@/server/db/queries/split";
import { SUMMARY_SQL } from "@/server/db/queries/summary";

import { openTestDatabase } from "@/../tests/harness/test-pool";

const WEEKS = 60;
const WEEK_MS = 7 * 86_400_000;
const FIRST_ROW = Date.parse("2025-03-03T09:00:00Z");

describe("one-year summary plan", () => {
  let close: () => Promise<void>;
  let plan = "";

  beforeAll(async () => {
    const database = await openTestDatabase();
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool: database.pool });
    const weekly = Array.from({ length: WEEKS }, (_, i) => new Date(FIRST_ROW + i * WEEK_MS));
    const edges = [new Date("2025-03-10T10:45:00Z"), new Date("2026-02-20T14:05:00Z")];
    const times = [...weekly, ...edges];
    await database.pool.query(
      `INSERT INTO api_requests (source, event_key, event_time, model, input_tokens, output_tokens, cost_microdollars)
       SELECT 'live', 'k' || t::text, t, 'claude-test-model', 1, 1, 1 FROM unnest($1::timestamptz[]) AS t`,
      [times],
    );
    await database.pool.query(
      `CALL refresh_continuous_aggregate('spend_1h', '2025-03-01T00:00:00Z', '2026-06-01T00:00:00Z')`,
    );
    const range = { source: "live" as const, from: new Date("2025-03-10T10:30:00Z"), to: new Date("2026-02-20T14:15:00Z") };
    plan = await withReadOnly(async (client) => {
      const split = await splitRange(client, "1h", range);
      const result = await client.query(`EXPLAIN (COSTS OFF) ${SUMMARY_SQL}`, splitParams(range, split));
      return result.rows.map((row: { "QUERY PLAN": string }) => row["QUERY PLAN"]).join("\n");
    });
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  it("reads whole hours from the spend_1h storage chunks", () => {
    expect(plan).toMatch(/_hyper_3_\d+_chunk/);
  });

  it("touches exactly the two edge chunks of api_requests", () => {
    const rawChunks = new Set(plan.match(/_hyper_1_\d+_chunk\b/g) ?? []);

    expect(rawChunks.size).toBe(2);
  });
});
