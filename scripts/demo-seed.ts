import type { UsageRecord, UsageRow } from "@/lib/contracts";
import { closePool } from "@/server/db/pool";
import { writeUsage } from "@/server/db/writer/usage";
import { refreshPending } from "@/server/db/writer/refresh";
import { hashId } from "@/server/identity";
import { priceUsage } from "@/server/pricing";

/** Writes generated rows for the `demo` source only. Run by hand: `pnpm demo:seed`. */
const DAYS = 60;
const SEED = 20_260_315;
const MS_PER_DAY = 86_400_000;
const MAX_REQUESTS_PER_DAY = 60;
const MIN_REQUESTS_PER_DAY = 15;
const SOURCE = "demo";

/** Three listed models and two the rate card does not know, so some rows stay unpriced. */
const MODELS = ["claude-sonnet-5-5", "claude-opus-5-5", "claude-haiku-4-5", "claude-demo-unlisted", null] as const;

function mulberry32(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function buildRows(): UsageRow[] {
  const random = mulberry32(SEED);
  const between = (min: number, max: number): number => min + Math.floor(random() * (max - min + 1));
  const today = Math.floor(Date.now() / MS_PER_DAY) * MS_PER_DAY;
  const rows: UsageRow[] = [];
  for (let day = DAYS; day >= 0; day -= 1) {
    const count = between(MIN_REQUESTS_PER_DAY, MAX_REQUESTS_PER_DAY);
    for (let n = 0; n < count; n += 1) {
      const cacheWrite = random() < 0.4 ? between(0, 20_000) : 0;
      const split = Math.floor(cacheWrite / 2);
      const record: UsageRecord = {
        eventKey: hashId("event", SOURCE, String(day), String(n)),
        eventTime: new Date(today - day * MS_PER_DAY + between(0, MS_PER_DAY - 1)),
        sessionHash: hashId("session", SOURCE, String(day), String(Math.floor(n / 8))),
        model: MODELS[between(0, MODELS.length - 1)] ?? null,
        tokens: {
          input: between(50, 8_000),
          output: between(20, 4_000),
          cacheRead: between(0, 60_000),
          cacheWrite,
          cacheWrite5m: split,
          cacheWrite1h: cacheWrite - split,
        },
        reportedCostMicrodollars: null,
        pricingModifiers: [],
      };
      const { reportedCostMicrodollars: _reported, pricingModifiers: _modifiers, ...stored } = record;
      rows.push({ ...stored, source: SOURCE, cost: priceUsage(record) });
    }
  }
  return rows;
}

async function main(): Promise<void> {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: DATABASE_URL may come from the shell.
  }
  try {
    const result = await writeUsage(buildRows(), "first-wins");
    await refreshPending(new Date());
    console.log(`demo rows: ${result.inserted} inserted, ${result.unchanged} already present`);
  } finally {
    await closePool();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Seeding failed");
  process.exitCode = 1;
});
