import { setFlagsFromString } from "node:v8";
import { runInNewContext } from "node:vm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import type { UsageRow } from "@/lib/contracts";
import { migrate } from "@/server/db/migrate";
import { writeUsage } from "@/server/db/writer/usage";
import type { WriteMode } from "@/server/db/writer/usage";

import { makeTokens, makeUsageRow } from "@/../tests/factories/usage";
import { openTestDatabase } from "@/../tests/harness/test-pool";
import { select } from "./select";
import type { Count } from "./select";

const MAX_RETAINED_BYTES = 4 * 1024 * 1024;

// Exposes gc at runtime because the db vitest config is not owned by this step.
function collector(): () => void {
  setFlagsFromString("--expose-gc");
  const gc = runInNewContext("gc") as () => void;
  return () => {
    gc();
    gc();
  };
}

type Stored = { input_tokens: number; cost_microdollars: number | null; event_time: Date };

function row(key: string, input: number, overrides: Partial<UsageRow> = {}): UsageRow {
  return makeUsageRow({
    eventKey: key,
    tokens: makeTokens({ input, output: 0 }),
    cost: { microdollars: input * 10, origin: "reported", priceVersion: null },
    ...overrides,
  });
}

describe("writeUsage", () => {
  let pool: Pool;
  let close: () => Promise<void>;
  let counter = 0;

  const prefix = (): string => `case-${(counter += 1)}`;
  const write = (rows: readonly UsageRow[], mode: WriteMode) => writeUsage(rows, mode, { pool });
  const stored = (key: string) =>
    select<Stored>(
      pool,
      "SELECT input_tokens, cost_microdollars, event_time FROM api_requests WHERE event_key = $1",
      [key],
    );

  const countRows = async (sql: string, params: unknown[] = []): Promise<number | undefined> =>
    (await select<Count>(pool, sql, params))[0]?.n;

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    await migrate({ pool });
  });

  afterAll(() => close());

  it.each(["first-wins", "keep-largest"] as const)("inserts nothing the second time in %s mode", async (mode) => {
    const batch = [row(`${prefix()}-a`, 10), row(`${prefix()}-b`, 20)];

    const first = await write(batch, mode);
    const second = await write(batch, mode);

    expect(first).toEqual({ inserted: 2, updated: 0, unchanged: 0, skipped: 0 });
    expect(second).toEqual({ inserted: 0, updated: 0, unchanged: 2, skipped: 0 });
    const [count] = await select<Count>(pool, "SELECT count(*)::int AS n FROM api_requests WHERE event_key = ANY($1)", [
      batch.map((r) => r.eventKey),
    ]);
    expect(count?.n).toBe(2);
  });

  it("collapses repeated keys within a batch", async () => {
    const key = `${prefix()}-dup`;

    const result = await write([row(key, 5), row(key, 5), row(key, 5)], "first-wins");

    expect(result).toEqual({ inserted: 1, updated: 0, unchanged: 2, skipped: 0 });
  });

  it("ignores a larger snapshot in first-wins mode", async () => {
    const key = `${prefix()}-fw`;
    await write([row(key, 10)], "first-wins");

    const result = await write([row(key, 500)], "first-wins");

    expect(result.unchanged).toBe(1);
    expect(await stored(key)).toMatchObject([{ input_tokens: 10, cost_microdollars: 100 }]);
  });

  it("replaces a smaller snapshot whole and keeps the stored event time", async () => {
    const key = `${prefix()}-grow`;
    await write([row(key, 10)], "keep-largest");
    const later = new Date("2026-01-15T18:00:00.000Z");

    const result = await write([row(key, 40, { eventTime: later })], "keep-largest");

    expect(result).toEqual({ inserted: 0, updated: 1, unchanged: 0, skipped: 0 });
    const [only] = await stored(key);
    expect(only?.input_tokens).toBe(40);
    expect(only?.cost_microdollars).toBe(400);
    expect(only?.event_time.toISOString()).toBe("2026-01-15T12:00:00.000Z");
  });

  it("keeps the stored snapshot when the new one is smaller or equal", async () => {
    const key = `${prefix()}-shrink`;
    await write([row(key, 30, { cost: { microdollars: 111, origin: "reported", priceVersion: null } })], "keep-largest");

    const smaller = await write([row(key, 5)], "keep-largest");
    const tie = await write([row(key, 30)], "keep-largest");

    expect(smaller.unchanged + tie.unchanged).toBe(2);
    expect(await stored(key)).toMatchObject([{ input_tokens: 30, cost_microdollars: 111 }]);
  });

  it("keeps the largest of snapshots that arrive together, and the first on a tie", async () => {
    const key = `${prefix()}-together`;
    const tieKey = `${prefix()}-tie`;

    await write(
      [
        row(key, 10),
        row(key, 70),
        row(key, 30),
        row(tieKey, 20, { cost: { microdollars: 1, origin: "reported", priceVersion: null } }),
        row(tieKey, 20, { cost: { microdollars: 2, origin: "reported", priceVersion: null } }),
      ],
      "keep-largest",
    );

    expect(await stored(key)).toMatchObject([{ input_tokens: 70 }]);
    expect(await stored(tieKey)).toMatchObject([{ cost_microdollars: 1 }]);
  });

  it("replaces an unpriced snapshot with a larger priced one", async () => {
    const key = `${prefix()}-priced`;
    await write([row(key, 10, { cost: { microdollars: null, origin: null, priceVersion: null } })], "keep-largest");

    await write([row(key, 20)], "keep-largest");

    expect(await stored(key)).toMatchObject([{ input_tokens: 20, cost_microdollars: 200 }]);
  });

  it("splits batches above the limit and counts every row", async () => {
    const name = prefix();
    const rows = Array.from({ length: 5_003 }, (_, index) => row(`${name}-${index}`, 1));

    const result = await write(rows, "first-wins");

    expect(result.inserted).toBe(5_003);
  });

  it("leaves no keys, rows or pending range after a failure, and the retry succeeds", async () => {
    const name = prefix();
    const good = row(`${name}-good`, 10);
    const bad = row(`${name}-bad`, 10, { model: "boom" });
    // A trigger makes the COPY fail after the keys were claimed, as a real insert error would.
    await pool.query(`CREATE OR REPLACE FUNCTION fail_boom() RETURNS trigger AS $$
      BEGIN IF NEW.model = 'boom' THEN RAISE EXCEPTION 'boom'; END IF; RETURN NEW; END $$ LANGUAGE plpgsql`);
    await pool.query("CREATE TRIGGER fail_boom BEFORE INSERT ON api_requests FOR EACH ROW EXECUTE FUNCTION fail_boom()");
    const pendingBefore = await countRows("SELECT count(*)::int AS n FROM pending_refreshes");

    await expect(write([good, bad], "first-wins")).rejects.toThrow("boom");

    const keys = await countRows("SELECT count(*)::int AS n FROM request_keys WHERE event_key LIKE $1", [`${name}-%`]);
    const rows = await countRows("SELECT count(*)::int AS n FROM api_requests WHERE event_key LIKE $1", [`${name}-%`]);
    const pendingAfter = await countRows("SELECT count(*)::int AS n FROM pending_refreshes");
    expect([keys, rows, pendingAfter]).toEqual([0, 0, pendingBefore]);

    await pool.query("DROP TRIGGER fail_boom ON api_requests");
    const retry = await write([good, bad], "first-wins");
    expect(retry.inserted).toBe(2);
  });

  it("skips and counts bad rows without aborting the batch", async () => {
    const name = prefix();
    const good = row(`${name}-good`, 10);
    const bad = [
      row(`${name}-nul-model`, 1, { model: "a\u0000b" }),
      row(`${name}-nul-key\u0000`, 1),
      row(`${name}-nul-session`, 1, { sessionHash: "x\u0000" }),
      row(`${name}-time`, 1, { eventTime: new Date("invalid") }),
      row(`${name}-float`, 1.5),
      row(`${name}-far`, 1, { eventTime: new Date(8.64e15) }),
      row(`${name}-early`, 1, { eventTime: new Date(-8.64e15) }),
    ];

    const result = await write([...bad, good], "first-wins");

    expect(result).toEqual({ inserted: 1, updated: 0, unchanged: 0, skipped: 7 });
    expect(await countRows("SELECT count(*)::int AS n FROM request_keys WHERE event_key LIKE $1", [`${name}-%`])).toBe(1);
  });

  it("stores each row once when two writers send the same keys together", async () => {
    const name = prefix();
    const rows = Array.from({ length: 200 }, (_, index) => row(`${name}-${index}`, 1));

    const results = await Promise.all([write(rows, "first-wins"), write([...rows].reverse(), "first-wins")]);

    expect(results.reduce((sum, result) => sum + result.inserted, 0)).toBe(200);
    const count = await countRows("SELECT count(*)::int AS n FROM api_requests WHERE event_key LIKE $1", [`${name}-%`]);
    expect(count).toBe(200);
  });

  it("records one pending range per day that covers every changed event time", async () => {
    const name = prefix();
    await pool.query("DELETE FROM pending_refreshes");

    await write(
      [
        row(`${name}-a`, 1, { eventTime: new Date("2026-02-01T10:00:00.000Z") }),
        row(`${name}-b`, 1, { eventTime: new Date("2026-02-03T10:00:00.500Z") }),
        row(`${name}-c`, 1, { eventTime: new Date("2026-02-01T23:00:00.000Z") }),
      ],
      "first-wins",
    );
    await write([row(`${name}-a`, 1, { eventTime: new Date("2026-02-01T10:00:00.000Z") })], "first-wins");

    const pending = await select<{ from_time: Date; to_time: Date }>(pool, "SELECT from_time, to_time FROM pending_refreshes");
    expect(pending.map((r) => [r.from_time.toISOString(), r.to_time.toISOString()])).toEqual([
      ["2026-02-01T10:00:00.000Z", "2026-02-01T23:00:00.001Z"],
      ["2026-02-03T10:00:00.500Z", "2026-02-03T10:00:00.501Z"],
    ]);
  });

  it("retains no memory proportional to 50,000 written rows", async () => {
    const name = prefix();
    const collect = collector();
    let rows: UsageRow[] | undefined = Array.from({ length: 50_000 }, (_, index) => row(`${name}-${index}`, 1));
    await write(rows.slice(0, 1_000), "first-wins");
    collect();
    const before = process.memoryUsage().heapUsed;

    const result = await write(rows, "first-wins");
    rows = undefined;
    collect();

    // The input is released, so what remains after a forced collection must be far below the roughly
    // 15 MiB the rows and their encoded form would take if the writer kept them.
    expect(result.inserted).toBe(49_000);
    expect(process.memoryUsage().heapUsed - before).toBeLessThan(MAX_RETAINED_BYTES);
  });
});
