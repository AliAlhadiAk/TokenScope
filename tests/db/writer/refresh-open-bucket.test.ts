import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import { migrate } from "@/server/db/migrate";
import { refreshPending } from "@/server/db/writer/refresh";
import { writeUsage } from "@/server/db/writer/usage";

import { makeTokens, makeUsageRow } from "@/../tests/factories/usage";
import { openTestDatabase } from "@/../tests/harness/test-pool";

import { select } from "./select";

type Totals = { source: string; requests: number; input: number };

describe("refreshPending with open buckets", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  const put = (key: string, at: string, source: "live" | "history" = "live") =>
    writeUsage(
      [makeUsageRow({ source, eventKey: key, eventTime: new Date(at), tokens: makeTokens({ input: 10, output: 1 }) })],
      "first-wins",
      { pool },
    );
  const refresh = (now: string) => refreshPending(new Date(now), { pool });
  const totals = (from: string, to: string) =>
    select<Totals>(
      pool,
      `SELECT source, count(*)::int AS requests, sum(input_tokens)::int AS input FROM api_requests
       WHERE event_time >= $1 AND event_time < $2 GROUP BY source ORDER BY source`,
      [from, to],
    );
  const aggregated = (view: "spend_1m" | "spend_1h" | "spend_1d", from: string, to: string) => {
    const statements = {
      spend_1m: "SELECT source, sum(request_count)::int AS requests, sum(input_tokens)::int AS input FROM spend_1m WHERE bucket >= $1 AND bucket < $2 GROUP BY source ORDER BY source",
      spend_1h: "SELECT source, sum(request_count)::int AS requests, sum(input_tokens)::int AS input FROM spend_1h WHERE bucket >= $1 AND bucket < $2 GROUP BY source ORDER BY source",
      spend_1d: "SELECT source, sum(request_count)::int AS requests, sum(input_tokens)::int AS input FROM spend_1d WHERE bucket >= $1 AND bucket < $2 GROUP BY source ORDER BY source",
    };
    return select<Totals>(pool, statements[view], [from, to]);
  };

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    await migrate({ pool });
  });

  afterAll(() => close());

  it("keeps the minute of a row written before the watermark passes it", async () => {
    await put("m-1", "2026-03-10T10:00:30.000Z");
    await refresh("2026-03-10T10:00:35.000Z");
    await put("m-2", "2026-03-10T10:01:58.000Z");

    await refresh("2026-03-10T10:02:02.000Z");

    const window = ["2026-03-10T10:00:00Z", "2026-03-10T10:02:00Z"] as const;
    expect(await aggregated("spend_1m", ...window)).toEqual(await totals(...window));
    expect((await aggregated("spend_1m", ...window))[0]?.requests).toBe(2);
  });

  it("keeps every view equal to the raw totals once all the buckets have closed", async () => {
    await put("h-1", "2026-03-20T10:00:30.000Z");
    await put("h-1", "2026-03-20T10:00:30.000Z", "history");
    await refresh("2026-03-20T10:30:00.000Z");
    await put("h-2", "2026-03-21T11:30:00.000Z");
    await put("h-3", "2026-03-20T10:45:00.000Z");

    await refresh("2026-03-22T00:00:10.000Z");

    const window = ["2026-03-20T00:00:00Z", "2026-03-22T00:00:00Z"] as const;
    const raw = await totals(...window);
    expect(raw.length).toBe(2);
    for (const view of ["spend_1m", "spend_1h", "spend_1d"] as const) {
      expect(await aggregated(view, ...window), view).toEqual(raw);
    }
    const pending = await select<{ n: number }>(pool, "SELECT count(*)::int AS n FROM pending_refreshes WHERE to_time <= '2026-03-22T00:00:00Z'");
    expect(pending[0]?.n).toBe(0);
  });

  it("merges many small writes in one day into one pending range", async () => {
    const dayRanges = () =>
      select<{ n: number }>(pool, "SELECT count(*)::int AS n FROM pending_refreshes WHERE from_time >= '2026-04-05' AND from_time < '2026-04-06'");
    for (let index = 0; index < 12; index += 1) {
      await put(`d-${index}`, `2026-04-05T0${index % 10}:00:${10 + index}.000Z`);
      await refresh("2026-04-05T12:00:00.000Z");
    }

    expect((await dayRanges())[0]?.n).toBe(1);

    await refresh("2026-04-07T00:00:10.000Z");

    expect((await dayRanges())[0]?.n).toBe(0);
    const window = ["2026-04-05T00:00:00Z", "2026-04-07T00:00:00Z"] as const;
    const raw = await totals(...window);
    for (const view of ["spend_1m", "spend_1h", "spend_1d"] as const) {
      expect(await aggregated(view, ...window), view).toEqual(raw);
    }
  });
});
