import "server-only";
import { setTimeout as delay } from "node:timers/promises";

import { log } from "@/server/log";

import { closeQueue, drain, haltDrain, reopenQueue } from "./queue";

export const DRAIN_INTERVAL_MS = 1_000;
export const MAX_DRAIN_BACKOFF_MS = 30_000;
export const SHUTDOWN_DRAIN_MS = 10_000;

type Loop = { abort: AbortController };

const STATE_KEY = Symbol.for("tokenscope.live-drain");
type Holder = { [STATE_KEY]?: Loop | null };

/** One second after a good drain; doubling after each failed one, up to 30 seconds. */
export function nextDrainDelayMs(failures: number): number {
  return Math.min(DRAIN_INTERVAL_MS * 2 ** failures, MAX_DRAIN_BACKOFF_MS);
}

async function drainOnce(): Promise<boolean> {
  try {
    await drain();
    return true;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const errorCode = typeof code === "string" && /^[A-Z0-9_]{1,32}$/.test(code) ? code : "unknown";
    log.error("live.drain_failed", { source: "live", errorCode });
    return false;
  }
}

async function run(signal: AbortSignal): Promise<void> {
  let failures = 0;
  while (!signal.aborted) {
    failures = (await drainOnce()) ? 0 : failures + 1;
    try {
      await delay(nextDrainDelayMs(failures), undefined, { signal });
    } catch {
      // Aborted: the loop ends.
    }
  }
}

/** Starts the drain loop once; a second call does nothing. */
export function startLiveDrain(): void {
  const holder = globalThis as Holder;
  if (holder[STATE_KEY]) return;
  reopenQueue();
  const abort = new AbortController();
  void run(abort.signal);
  holder[STATE_KEY] = { abort };
}

/**
 * Refuses new events, then drains what is queued for at most `SHUTDOWN_DRAIN_MS`.
 * Rows still queued after that are lost; the count is logged.
 */
export async function stopLiveDrain(timeoutMs: number = SHUTDOWN_DRAIN_MS): Promise<void> {
  const holder = globalThis as Holder;
  const loop = holder[STATE_KEY];
  closeQueue();
  loop?.abort.abort();
  holder[STATE_KEY] = null;
  const timer = new AbortController();
  const timeout = delay(timeoutMs, "timeout", { signal: timer.signal }).catch(() => "aborted");
  const result = await Promise.race([drainOnce().then((good) => (good ? "drained" : "failed")), timeout]);
  timer.abort();
  if (result !== "drained") haltDrain();
  if (result !== "drained") log.warn("live.shutdown_undrained", { source: "live", reason: result });
}
