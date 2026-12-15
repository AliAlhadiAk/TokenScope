// Deterministic ingestion verification on a disposable TimescaleDB container with synthetic fixtures only.
// Prints one line per scenario and exits nonzero if any fails. Never touches the dev database or real transcripts.
import { appendFile, cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Pool } from "pg";

import type { Source } from "@/lib/contracts";
import { hashId } from "@/server/identity";
import { migrate } from "@/server/db/migrate";
import { closePool, createPool } from "@/server/db/pool";
import { getModelBreakdown } from "@/server/db/queries/models";
import { getSeries } from "@/server/db/queries/series";
import { getSummary } from "@/server/db/queries/summary";
import { refreshPending } from "@/server/db/writer/refresh";
import { writeUsage } from "@/server/db/writer/usage";
import { scanOnce } from "@/server/ingestion/collector";
import type { ScanResult } from "@/server/ingestion/collector";

import { PROJECTS_FIXTURE, assistantLine, jsonl } from "../fixtures/transcripts/lines";
import { createTestDatabase, startTestDatabase } from "../tests/harness/database";

const NOW = new Date("2026-02-01T00:00:00.000Z");
const WINDOW = { from: new Date("2026-01-15T00:00:00.000Z"), to: new Date("2026-01-17T00:00:00.000Z") };
const FIXTURE_REQUESTS = 7;

type Env = { pool: Pool; root: string; scan: () => Promise<ScanResult>; count: () => Promise<number> };

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

function line(requestId: string, output = 10): string {
  return assistantLine({ requestId, usage: { input_tokens: 100, output_tokens: output } });
}

async function one<T extends object>(pool: Pool, sql: string, params: unknown[] = []): Promise<T> {
  const row = (await pool.query<T & object>(sql, params)).rows[0];
  if (!row) throw new Error("query returned no row");
  return row;
}

async function makeEnv(adminUrl: string, fixture: boolean): Promise<{ env: Env; url: string; close: () => Promise<void> }> {
  const { url } = await createTestDatabase(adminUrl);
  const pool = createPool(url);
  await migrate({ pool });
  const root = await mkdtemp(join(tmpdir(), "tokenscope-verify-"));
  if (fixture) await cp(PROJECTS_FIXTURE, root, { recursive: true });
  const env: Env = {
    pool,
    root,
    scan: () => scanOnce(root, { pool, now: NOW }),
    count: async () => (await one<{ n: number }>(env.pool, "SELECT count(*)::bigint AS n FROM api_requests")).n,
  };
  const close = async (): Promise<void> => {
    await env.pool.end().catch(() => undefined);
    await rm(root, { recursive: true, force: true });
  };
  return { env, url, close };
}

async function backfill(env: Env): Promise<void> {
  const result = await env.scan();
  check(result.inserted === FIXTURE_REQUESTS, `inserted ${result.inserted}, expected ${FIXTURE_REQUESTS}`);
  check(result.skipped["not-usage"] === 3 && result.skipped["invalid-json"] === 1, "skip counts differ");
  check((await env.count()) === FIXTURE_REQUESTS, "stored row count differs");
}

async function append(env: Env): Promise<void> {
  const file = join(env.root, "session.jsonl");
  await writeFile(file, jsonl([line("req_v_a")]));
  await env.scan();
  await appendFile(file, jsonl([line("req_v_b"), line("req_v_c")]));
  const second = await env.scan();
  check(second.lines === 2 && second.inserted === 2, `second scan read ${second.lines} lines, inserted ${second.inserted}`);
  check((await env.count()) === 3, "expected 3 requests");
}

async function growing(env: Env): Promise<void> {
  await env.scan();
  const output = async (): Promise<number> =>
    (await one<{ o: number }>(env.pool, "SELECT output_tokens AS o FROM api_requests WHERE event_key = $1", [hashId("request", "req_syn_001")])).o;
  check((await output()) === 90, "in-file snapshots were not merged to the largest");
  await appendFile(join(env.root, "-synthetic-alpha", "0001-session.jsonl"), jsonl([assistantLine({
    requestId: "req_syn_001", model: "claude-sonnet-4-6", timestamp: "2026-01-15T10:00:09.000Z",
    usage: { input_tokens: 100, output_tokens: 120, cache_creation_input_tokens: 200, cache_read_input_tokens: 1000,
      cache_creation: { ephemeral_5m_input_tokens: 200, ephemeral_1h_input_tokens: 0 } },
  })]));
  const second = await env.scan();
  check(second.updated === 1 && second.inserted === 0, "later snapshot did not replace the stored one");
  check((await output()) === 120 && (await env.count()) === FIXTURE_REQUESTS, "snapshots were added together");
}

async function incomplete(env: Env): Promise<void> {
  const file = join(env.root, "session.jsonl");
  const text = line("req_v_partial");
  await writeFile(file, jsonl([line("req_v_whole")]) + text.slice(0, 30));
  const first = await env.scan();
  check(first.inserted === 1 && first.skipped["invalid-json"] === 0, "incomplete line was read");
  await appendFile(file, `${text.slice(30)}\n`);
  const second = await env.scan();
  check(second.inserted === 1 && (await env.count()) === 2, "completed line was not counted once");
}

async function replay(env: Env): Promise<void> {
  await env.scan();
  const again = await env.scan();
  check(again.inserted === 0 && again.lines === 0, "rescan read or added data");
  await cp(join(env.root, "-synthetic-alpha"), join(env.root, "-synthetic-copy"), { recursive: true });
  const copied = await env.scan();
  check(copied.lines > 0 && copied.inserted === 0 && copied.updated === 0, "copied file added requests");
  check((await env.count()) === FIXTURE_REQUESTS, "request count changed");
}

async function restart(env: Env, url: string): Promise<void> {
  await env.scan();
  await env.pool.end();
  const pool = createPool(url);
  env.pool = pool;
  const rescan = (): Promise<ScanResult> => scanOnce(env.root, { pool, now: NOW });
  await appendFile(join(env.root, "-synthetic-beta", "0002-session.jsonl"), jsonl([line("req_v_after_restart")]));
  const resumed = await rescan();
  check(resumed.lines === 1 && resumed.inserted === 1, `resumed scan read ${resumed.lines} lines`);
  await pool.query("DELETE FROM collector_checkpoints");
  const lost = await rescan();
  check(lost.inserted === 0 && lost.updated === 0, "rows committed before a lost checkpoint were added again");
  check((await env.count()) === FIXTURE_REQUESTS + 1, "request count changed");
}

async function truncated(env: Env): Promise<void> {
  const file = join(env.root, "session.jsonl");
  await writeFile(file, jsonl([line("req_v_1"), line("req_v_2"), line("req_v_3")]));
  await env.scan();
  await writeFile(file, jsonl([line("req_v_1"), line("req_v_4")]));
  const shorter = await env.scan();
  check(shorter.restarted === 1 && shorter.inserted === 1, "truncated file was not rescanned");
  await writeFile(file, jsonl([line("req_v_5"), line("req_v_6")]));
  const replaced = await env.scan();
  check(replaced.restarted === 1 && replaced.inserted === 2, "same-size replacement was not rescanned");
  check((await env.count()) === 6, "request count differs");
}

async function pricing(env: Env): Promise<void> {
  await env.scan();
  const cost = (key: string) =>
    one<{ c: number | null; o: string | null }>(env.pool, "SELECT cost_microdollars AS c, cost_origin AS o FROM api_requests WHERE event_key = $1", [key]);
  const reported = await cost(hashId("request", "req_syn_002"));
  const rated = await cost(hashId("request", "req_syn_001"));
  const unknown = await cost(hashId("request", "req_syn_004"));
  const ambiguous = await cost(hashId("request", "req_syn_005"));
  check(reported.o === "reported" && reported.c === 12_300, "reported cost did not win");
  check(rated.o === "rate-card" && rated.c === 2_700, "rate card was not applied");
  check(unknown.c === null && ambiguous.c === null, "unpriceable rows got a cost");
}

const RAW_TOTALS = `
SELECT count(*)::bigint AS requests, coalesce(sum(input_tokens), 0)::bigint AS input,
       sum(cost_microdollars)::bigint AS cost, count(cost_microdollars)::bigint AS priced
FROM api_requests WHERE source = $1 AND event_time >= $2 AND event_time < $3`;
const ROLLUP_TOTALS = {
  spend_1m: "SELECT coalesce(sum(request_count), 0)::bigint AS requests, coalesce(sum(input_tokens), 0)::bigint AS input, sum(priced_cost_microdollars)::bigint AS cost, coalesce(sum(priced_count), 0)::bigint AS priced FROM spend_1m WHERE source = $1 AND bucket >= $2 AND bucket < $3",
  spend_1h: "SELECT coalesce(sum(request_count), 0)::bigint AS requests, coalesce(sum(input_tokens), 0)::bigint AS input, sum(priced_cost_microdollars)::bigint AS cost, coalesce(sum(priced_count), 0)::bigint AS priced FROM spend_1h WHERE source = $1 AND bucket >= $2 AND bucket < $3",
  spend_1d: "SELECT coalesce(sum(request_count), 0)::bigint AS requests, coalesce(sum(input_tokens), 0)::bigint AS input, sum(priced_cost_microdollars)::bigint AS cost, coalesce(sum(priced_count), 0)::bigint AS priced FROM spend_1d WHERE source = $1 AND bucket >= $2 AND bucket < $3",
} as const;

async function demoCopy(env: Env): Promise<void> {
  const rows = await env.pool.query<{ event_key: string; event_time: Date }>("SELECT event_key, event_time FROM api_requests");
  await writeUsage(rows.rows.map((row) => ({
    source: "demo" as Source, eventKey: row.event_key, eventTime: row.event_time, sessionHash: null, model: "claude-demo",
    tokens: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, cacheWrite5m: null, cacheWrite1h: null },
    cost: { microdollars: 5, origin: "reported", priceVersion: null },
  })), "first-wins", { pool: env.pool });
}

async function aggregates(env: Env): Promise<void> {
  await env.scan();
  await demoCopy(env);
  await refreshPending(NOW, { pool: env.pool });
  for (const source of ["claude-local", "demo"] as const) {
    const params = [source, WINDOW.from, WINDOW.to];
    const raw = JSON.stringify(await one(env.pool, RAW_TOTALS, params));
    for (const [view, sql] of Object.entries(ROLLUP_TOTALS)) {
      const rollup = JSON.stringify(await one(env.pool, sql, params));
      check(rollup === raw, `${view} for ${source} is ${rollup}, raw rows are ${raw}`);
    }
  }
}

async function sources(env: Env, url: string): Promise<void> {
  await env.scan();
  await demoCopy(env);
  process.env.DATABASE_URL = url;
  const local = await getSummary({ source: "claude-local", ...WINDOW });
  const demo = await getSummary({ source: "demo", ...WINDOW });
  check(local.context.source === "claude-local" && demo.context.source === "demo", "context names the wrong source");
  check(local.data.requests === FIXTURE_REQUESTS && demo.data.requests === FIXTURE_REQUESTS, "request counts combined");
  check(demo.data.tokens.input === FIXTURE_REQUESTS && local.data.tokens.input > FIXTURE_REQUESTS, "token totals combined");
  check(demo.data.costMicrodollars === 5 * FIXTURE_REQUESTS, "cost totals combined");
  const series = await getSeries({ source: "demo", ...WINDOW }, "1h");
  check(series.data.reduce((sum, point) => sum + point.requests, 0) === FIXTURE_REQUESTS, "series combined sources");
  const models = await getModelBreakdown({ source: "demo", ...WINDOW }, 50);
  check(models.data.length === 1 && models.data[0]?.model === "claude-demo", "model breakdown combined sources");
  const keys = await one<{ n: number }>(env.pool, "SELECT count(*)::bigint AS n FROM request_keys");
  check(keys.n === 2 * FIXTURE_REQUESTS, "a key was deduplicated across sources");
  await closePool();
}

type Scenario = { name: string; fixture: boolean; run: (env: Env, url: string) => Promise<void> };

const SCENARIOS: readonly Scenario[] = [
  { name: "backfill of existing session files", fixture: true, run: backfill },
  { name: "appended records picked up on the next scan", fixture: false, run: append },
  { name: "growing snapshots merge without double-counting", fixture: true, run: growing },
  { name: "incomplete trailing line waits for completion", fixture: false, run: incomplete },
  { name: "replay and copied files add no requests", fixture: true, run: replay },
  { name: "restart recovery from persisted offsets", fixture: true, run: restart },
  { name: "truncated or replaced file rescanned safely", fixture: false, run: truncated },
  { name: "pricing: reported wins, rate card applies, unknown stays NULL", fixture: true, run: pricing },
  { name: "aggregate equality: spend_1m/1h/1d equal raw rows per source", fixture: true, run: aggregates },
  { name: "sources never combine", fixture: true, run: sources },
];

async function main(): Promise<void> {
  // Info logs from the collector would bury the one-line results; warnings and errors still reach stderr.
  console.log = () => undefined;
  const database = await startTestDatabase();
  let failures = 0;
  try {
    for (const [index, scenario] of SCENARIOS.entries()) {
      const { env, url, close } = await makeEnv(database.url, scenario.fixture);
      try {
        await scenario.run(env, url);
        process.stdout.write(`PASS ${index + 1}. ${scenario.name}\n`);
      } catch (error) {
        failures += 1;
        process.stdout.write(`FAIL ${index + 1}. ${scenario.name}: ${error instanceof Error ? error.message : "error"}\n`);
      } finally {
        await close().catch(() => undefined);
      }
    }
  } finally {
    await database.stop();
  }
  process.stdout.write(`${SCENARIOS.length - failures}/${SCENARIOS.length} scenarios passed\n`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  process.stderr.write(`verify:ingestion could not run: ${error instanceof Error ? error.message : "error"}\n`);
  process.exitCode = 1;
});
