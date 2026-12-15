import "server-only";
import { setTimeout as delay } from "node:timers/promises";

import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";
import { refreshPending } from "@/server/db/writer/refresh";
import { getEnv } from "@/server/env";
import { scanOnce } from "@/server/ingestion/collector";
import { collectorState, failureAt } from "@/server/ingestion/collector/status";
import { startLiveDrain, stopLiveDrain } from "@/server/ingestion/live/drain-loop";
import { closeQueue } from "@/server/ingestion/live/queue";
import { log } from "@/server/log";

export const POLL_INTERVAL_MS = 5_000;
export const MAX_BACKOFF_MS = 60_000;

type WorkerState = { loop: Promise<void> | null; abort: AbortController | null };

// Survives a second module instance (dev reload, separate bundles), so two loops never run.
const STATE_KEY = Symbol.for("tokenscope.workers");
type StateHolder = { [STATE_KEY]?: WorkerState };

function workerState(): WorkerState {
  const holder = globalThis as StateHolder;
  holder[STATE_KEY] ??= { loop: null, abort: null };
  return holder[STATE_KEY];
}

/** Error class and SQLSTATE or errno code only: messages can carry paths or SQL. */
function classify(error: unknown): { errorCode: string; reason: string } {
  const code = (error as { code?: unknown } | null)?.code;
  return {
    errorCode: typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "unknown",
    reason: error instanceof Error ? error.constructor.name : "non-error",
  };
}

async function scanStep(root: string | null, signal: AbortSignal): Promise<boolean> {
  if (root === null) return true;
  try {
    await scanOnce(root, { signal });
    collectorState().lastScanFailure = null;
    return true;
  } catch (error) {
    const fields = classify(error);
    collectorState().lastScanFailure = failureAt(fields.errorCode);
    log.error("collector.scan_failed", { source: "claude-local", ...fields });
    return false;
  }
}

async function refreshStep(): Promise<boolean> {
  try {
    await refreshPending(new Date());
    const state = collectorState();
    state.lastRefreshAt = new Date().toISOString();
    state.lastRefreshFailure = null;
    return true;
  } catch (error) {
    const fields = classify(error);
    collectorState().lastRefreshFailure = failureAt(fields.errorCode);
    log.error("aggregates.refresh_failed", fields);
    return false;
  }
}

/** Five seconds after a good cycle; doubling after each failed one, up to a minute. */
export function nextDelayMs(failures: number): number {
  return Math.min(POLL_INTERVAL_MS * 2 ** failures, MAX_BACKOFF_MS);
}

async function sleep(ms: number, signal: AbortSignal): Promise<void> {
  try {
    await delay(ms, undefined, { signal });
  } catch {
    // Aborted: the loop checks the signal and stops.
  }
}

// Scan, then refresh, then wait: one cycle at a time, so scans never overlap.
async function runLoop(root: string | null, signal: AbortSignal): Promise<void> {
  let failures = 0;
  while (!signal.aborted) {
    const scanned = await scanStep(root, signal);
    const refreshed = signal.aborted || (await refreshStep());
    failures = scanned && refreshed ? 0 : failures + 1;
    await sleep(nextDelayMs(failures), signal);
  }
}

function onSigterm(): void {
  void stopWorkers();
}

/**
 * Starts the collector (when `LocalUsage__Enabled`) and the aggregate refresh in one loop.
 * Safe to call twice: a second call while the loop runs does nothing.
 */
export function startWorkers(): void {
  const state = workerState();
  if (state.loop) return;
  const env = getEnv();
  const abort = new AbortController();
  state.abort = abort;
  state.loop = runLoop(env.LocalUsage__Enabled ? env.LocalUsage__ClaudePath : null, abort.signal);
  startLiveDrain();
  process.once("SIGTERM", onSigterm);
  log.info("workers.started", { ok: env.LocalUsage__Enabled });
}

/**
 * Applies pending migrations, then starts the workers, which need the schema.
 * @param production A failed migration ends the process in production, because Next keeps serving
 * when `register()` throws; in development it is logged and the workers stay off.
 */
export async function migrateThenStartWorkers(production: boolean): Promise<void> {
  try {
    await migrate();
  } catch (error) {
    log.error("startup.migrate_failed", classify(error));
    if (production) process.exit(1);
    return;
  }
  startWorkers();
}

/**
 * Stops the loop after the batch in progress commits, then closes the pool.
 * Safe to call when nothing runs.
 */
export async function stopWorkers(): Promise<void> {
  const state = workerState();
  const loop = state.loop;
  if (!loop) return;
  process.removeListener("SIGTERM", onSigterm);
  closeQueue();
  state.abort?.abort();
  // The live drain has its own 10-second limit, so it runs beside the collector stop, not after it.
  await Promise.all([loop, stopLiveDrain()]);
  state.loop = null;
  state.abort = null;
  await closePool();
  log.info("workers.stopped");
}
