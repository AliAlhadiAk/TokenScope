import type { Pool, PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { assistantLine, jsonl } from "@/../fixtures/transcripts/lines";
import { ApiError } from "@/server/api/errors";
import { migrate } from "@/server/db/migrate";
import { MAX_BATCH_ROWS } from "@/server/db/writer/usage";
import { commitPreview } from "@/server/ingestion/import/commit";
import { readUpload } from "@/server/ingestion/import/read-upload";
import { createPreviewStore } from "@/server/ingestion/import/store";
import type { PreviewStore } from "@/server/ingestion/import/store";

import { openTestDatabase } from "@/../tests/harness/test-pool";

const NOW = new Date("2026-02-01T00:00:00.000Z");

function line(requestId: string, output = 10): string {
  return assistantLine({ requestId, timestamp: "2026-01-15T12:00:00.000Z", usage: { input_tokens: 100, output_tokens: output } });
}

async function stage(store: PreviewStore, lines: string[]): Promise<string> {
  const request = new Request("http://127.0.0.1:5299/x", { method: "POST", headers: { "content-type": "application/x-ndjson" }, body: jsonl(lines) });
  const { rows, summary } = await readUpload(request, NOW);
  const id = crypto.randomUUID();
  store.add(id, rows, summary);
  return id;
}

/** A pool whose transactions fail at COMMIT, after the rows were written inside them. */
function failingCommit(pool: Pool, failOn = 1): Pool {
  let commits = 0;
  return {
    connect: async (): Promise<PoolClient> => {
      const client = await pool.connect();
      const wrapped = Object.create(client) as PoolClient;
      const query = client.query.bind(client) as (...args: unknown[]) => unknown;
      Object.assign(wrapped, {
        query: (...args: unknown[]) => (args[0] === "COMMIT" && ++commits === failOn ? Promise.reject(new Error("commit failed")) : query(...args)),
      });
      return wrapped;
    },
  } as unknown as Pool;
}

describe("import commit", () => {
  let pool: Pool;
  let close: () => Promise<void>;

  beforeAll(async () => {
    const database = await openTestDatabase();
    pool = database.pool;
    close = database.close;
    await migrate({ pool });
  });

  afterAll(async () => close());

  const stored = async (): Promise<{ source: string; event_key: string; output_tokens: number }[]> =>
    (await pool.query<{ source: string; event_key: string; output_tokens: number }>("SELECT source, event_key, output_tokens FROM api_requests ORDER BY event_key")).rows;

  it("imports under history, and the same file again changes nothing", async () => {
    const store = createPreviewStore();
    const first = await commitPreview(store, await stage(store, [line("a1"), line("a2")]), { pool });
    const again = await commitPreview(store, await stage(store, [line("a1"), line("a2")]), { pool });

    expect(first.data).toEqual({ inserted: 2, alreadyKnown: 0 });
    expect(again.data).toEqual({ inserted: 0, alreadyKnown: 2 });
    expect(first.context.source).toBe("history");
    expect((await stored()).filter((row) => row.source !== "history")).toEqual([]);
  });

  it("keeps the first imported version when two files share a request", async () => {
    const store = createPreviewStore();
    await commitPreview(store, await stage(store, [line("b1", 10)]), { pool });
    const second = await commitPreview(store, await stage(store, [line("b1", 99), line("b2", 7)]), { pool });
    const rows = await stored();

    expect(second.data).toEqual({ inserted: 1, alreadyKnown: 1 });
    expect(rows.filter((row) => row.output_tokens === 99)).toEqual([]);
  });

  it("imports once when two commits arrive at the same time", async () => {
    const store = createPreviewStore();
    const id = await stage(store, [line("c1"), line("c2")]);

    const results = await Promise.allSettled([commitPreview(store, id, { pool }), commitPreview(store, id, { pool })]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result): result is PromiseRejectedResult => result.status === "rejected");

    expect(fulfilled).toHaveLength(1);
    expect(rejected[0]?.reason).toMatchObject({ code: "not_found" });
    expect(fulfilled[0]).toMatchObject({ value: { data: { inserted: 2 } } });
  });

  it("stores nothing when the write fails, and the preview can be committed again", async () => {
    const store = createPreviewStore();
    const id = await stage(store, [line("d1")]);
    const before = (await stored()).length;

    const failure = await commitPreview(store, id, { pool: failingCommit(pool) }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ApiError);
    expect(failure).toMatchObject({ code: "unavailable" });
    expect((await stored()).length).toBe(before);

    const retry = await commitPreview(store, id, { pool });
    expect(retry.data).toEqual({ inserted: 1, alreadyKnown: 0 });
  });

  it("says expired for an old preview and not found for an unknown one", async () => {
    const clock = { ms: 0 };
    const store = createPreviewStore({ now: () => clock.ms });
    const id = await stage(store, [line("e1")]);
    clock.ms += 10 * 60_000;

    await expect(commitPreview(store, id, { pool })).rejects.toMatchObject({ code: "preview_expired" });
    await expect(commitPreview(store, crypto.randomUUID(), { pool })).rejects.toMatchObject({ code: "not_found" });
  });
});

describe("import commit across write parts", () => {
  it("reports possible partial storage, restores the preview, and a retry stores the rest once", async () => {
    const database = await openTestDatabase();
    try {
      await migrate({ pool: database.pool });
      const store = createPreviewStore();
      const total = MAX_BATCH_ROWS + 500;
      const id = await stage(store, Array.from({ length: total }, (_, index) => line(`p${index}`)));
      const count = async (): Promise<number> => Number((await database.pool.query<{ n: string }>("SELECT count(*) AS n FROM api_requests")).rows[0]?.n);

      const failure = await commitPreview(store, id, { pool: failingCommit(database.pool, 2) }).catch((error: unknown) => error);
      expect(failure).toMatchObject({ code: "unavailable", message: expect.stringContaining("Some rows may already be saved") as unknown });
      expect(await count()).toBe(MAX_BATCH_ROWS);

      const retry = await commitPreview(store, id, { pool: database.pool });
      expect(retry.data).toEqual({ inserted: 500, alreadyKnown: MAX_BATCH_ROWS });
      expect(await count()).toBe(total);
    } finally {
      await database.close();
    }
  });
});
