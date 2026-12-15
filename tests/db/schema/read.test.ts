import type { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { withReadOnly } from "@/server/db/read";

import { openTestDatabase } from "@/../tests/harness/test-pool";

describe("withReadOnly", () => {
  let close: () => Promise<void>;
  let pool: Pool;

  beforeAll(async () => {
    const database = await openTestDatabase();
    close = database.close;
    pool = database.pool;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool: database.pool });
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  it("returns query results", async () => {
    const rows = await withReadOnly((client) => client.query("SELECT count(*) AS n FROM api_requests"));

    expect(rows.rows[0]).toEqual({ n: 0 });
  });

  it("rejects an INSERT", async () => {
    const attempt = withReadOnly((client) =>
      client.query(
        "INSERT INTO request_keys (source, event_key, event_time) VALUES ('live', 'k', now())",
      ),
    );

    await expect(attempt).rejects.toMatchObject({ code: "25006" });
  });

  it("gives the reader role no INSERT privilege", async () => {
    const result = await withReadOnly((client) =>
      client.query(
        "SELECT has_table_privilege('tokenscope_reader', 'request_keys', 'INSERT') AS can_insert, has_table_privilege('tokenscope_reader', 'request_keys', 'SELECT') AS can_select",
      ),
    );

    expect(result.rows[0]).toEqual({ can_insert: false, can_select: true });
  });

  it("cancels a statement that runs past five seconds", async () => {
    const attempt = withReadOnly((client) => client.query("SELECT pg_sleep(6)"));

    await expect(attempt).rejects.toMatchObject({ code: "57014" });
  });

  it("leaves the connection usable after a failure", async () => {
    await withReadOnly((client) => client.query("SELECT pg_sleep(6)")).catch(() => undefined);

    const rows = await withReadOnly((client) => client.query("SELECT 1 AS one"));

    expect(rows.rows[0]).toEqual({ one: 1 });
  });

  it("runs in UTC regardless of the server setting", async () => {
    const result = await withReadOnly((client) => client.query("SELECT current_setting('TimeZone') AS zone"));

    expect(result.rows[0]).toEqual({ zone: "UTC" });
  });

  it("does not see a row committed by another connection between two reads", async () => {
    const count = (): string => "SELECT count(*) AS n FROM api_requests WHERE event_key = 'snapshot-row'";

    const reads = await withReadOnly(async (client) => {
      const before = await client.query(count());
      await pool.query(
        "INSERT INTO api_requests (source, event_key, event_time) VALUES ('live', 'snapshot-row', now())",
      );
      const after = await client.query(count());
      return [before.rows[0] as unknown, after.rows[0] as unknown];
    });
    const later = await withReadOnly((client) => client.query(count()));

    expect(reads).toEqual([{ n: 0 }, { n: 0 }]);
    expect(later.rows[0]).toEqual({ n: 1 });
  });
});
