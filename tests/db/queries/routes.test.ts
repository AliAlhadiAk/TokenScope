import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET as getModels } from "@/app/api/models/route";
import { GET as getSeriesRoute } from "@/app/api/series/route";
import { GET as getSummaryRoute } from "@/app/api/summary/route";
import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";

import { openTestDatabase } from "@/../tests/harness/test-pool";

const BASE = "http://127.0.0.1:5299";
const VALID = "source=live&from=2026-01-15T00:00:00Z&to=2026-01-16T00:00:00Z";

type Handler = (request: Request) => Promise<Response>;

function call(handler: Handler, path: string, query: string): Promise<Response> {
  return handler(new Request(`${BASE}${path}?${query}`));
}

describe("read routes", () => {
  let close: () => Promise<void>;

  beforeAll(async () => {
    const database = await openTestDatabase();
    close = database.close;
    process.env.DATABASE_URL = database.url;
    await migrate({ pool: database.pool });
    await database.pool.query(
      `INSERT INTO api_requests (source, event_key, event_time, model, input_tokens, output_tokens, cost_microdollars)
       VALUES ('live', 'a', '2026-01-15T12:00:00Z', 'claude-test-model', 10, 5, 100),
              ('demo', 'a', '2026-01-15T12:00:00Z', 'claude-test-model', 99, 5, 100)`,
    );
  });

  afterAll(async () => {
    await closePool();
    await close();
  });

  it("returns data with context and no-store", async () => {
    const response = await call(getSummaryRoute, "/api/summary", VALID);
    const body = (await response.json()) as { context: Record<string, unknown>; data: Record<string, unknown> };

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(body.context).toMatchObject({ source: "live", pricedCount: 1, unpricedCount: 0, estimate: true });
    expect(body.data).toMatchObject({ requests: 1, costMicrodollars: 100 });
  });

  it("serves series and models for the same source", async () => {
    const series = await call(getSeriesRoute, "/api/series", `${VALID}&bucket=1h`);
    const models = await call(getModels, "/api/models", `${VALID}&limit=5`);

    expect(series.status).toBe(200);
    expect(((await series.json()) as { data: unknown[] }).data).toHaveLength(24);
    expect(((await models.json()) as { data: { model: string; requests: number }[] }).data).toMatchObject([
      { model: "claude-test-model", requests: 1 },
    ]);
  });

  const BAD: [string, Handler, string, string][] = [
    ["a missing source", getSummaryRoute, "/api/summary", "from=2026-01-15T00:00:00Z&to=2026-01-16T00:00:00Z"],
    ["an unknown source", getSummaryRoute, "/api/summary", VALID.replace("live", "all")],
    ["a reversed range", getSummaryRoute, "/api/summary", "source=live&from=2026-01-16T00:00:00Z&to=2026-01-15T00:00:00Z"],
    ["a range over the maximum", getSummaryRoute, "/api/summary", "source=live&from=2024-01-01T00:00:00Z&to=2026-01-01T00:00:00Z"],
    ["an unknown parameter", getSummaryRoute, "/api/summary", `${VALID}&extra=1`],
    ["a repeated parameter", getSummaryRoute, "/api/summary", `${VALID}&source=demo`],
    ["an offset timestamp", getSummaryRoute, "/api/summary", "source=live&from=2026-01-15T00:00:00%2B02:00&to=2026-01-16T00:00:00Z"],
    ["an unknown bucket", getSeriesRoute, "/api/series", `${VALID}&bucket=1w`],
    ["too many points for a named bucket", getSeriesRoute, "/api/series", "source=live&from=2026-01-01T00:00:00Z&to=2026-01-15T00:00:00Z&bucket=1m"],
    ["a limit over the maximum", getModels, "/api/models", `${VALID}&limit=501`],
  ];

  it.each(BAD)("rejects %s with 400", async (_name, handler, path, query) => {
    const response = await call(handler, path, query);
    const body = (await response.json()) as { error: { code: string } };

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("invalid_request");
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });
});
