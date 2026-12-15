import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import { migrate } from "@/server/db/migrate";

import { openTestDatabase } from "@/../tests/harness/test-pool";

const UNIQUE_VIOLATION = "23505";

describe("request_keys", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    await migrate({ pool });
  });

  afterAll(() => close());

  const claim = (source: string, key: string): Promise<unknown> =>
    pool.query("INSERT INTO request_keys (source, event_key, event_time) VALUES ($1, $2, now())", [source, key]);

  it("accepts the same event key for two sources", async () => {
    await claim("live", "same-key");

    await expect(claim("history", "same-key")).resolves.toBeDefined();
  });

  it("refuses the same event key twice for one source", async () => {
    await claim("claude-local", "dup-key");

    await expect(claim("claude-local", "dup-key")).rejects.toMatchObject({ code: UNIQUE_VIOLATION });
  });
});
