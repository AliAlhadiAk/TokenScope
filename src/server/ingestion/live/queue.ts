import "server-only";

import type { UsageRow } from "@/lib/contracts";
import { writeUsage } from "@/server/db/writer/usage";
import type { WriteOptions } from "@/server/db/writer/usage";

export const QUEUE_CAPACITY = 10_000;
export const DRAIN_BATCH_ROWS = 1_000;

type QueueState = {
  rows: UsageRow[];
  refusedBatches: number;
  closed: boolean;
  /** Set after the shutdown timeout: no new write may start, so none opens a pool after it closes. */
  halted: boolean;
  draining: Promise<void> | null;
};

export type QueueStatus = { depth: number; capacity: number; refusedBatches: number };

// Route handlers and instrumentation can be separate module instances, so the queue is shared through globalThis.
const STATE_KEY = Symbol.for("tokenscope.live-queue");
type StateHolder = { [STATE_KEY]?: QueueState };

function state(): QueueState {
  const holder = globalThis as StateHolder;
  holder[STATE_KEY] ??= { rows: [], refusedBatches: 0, closed: false, halted: false, draining: null };
  return holder[STATE_KEY];
}

/**
 * Adds a batch to the in-memory queue, all or nothing.
 * Rows still in memory are lost if the process crashes; there is no durable queue.
 * @returns False, and counts a refused batch, when the rows do not fit or the queue is closed.
 */
export function enqueue(rows: UsageRow[]): boolean {
  const queue = state();
  if (queue.closed || queue.rows.length + rows.length > QUEUE_CAPACITY) {
    queue.refusedBatches += 1;
    return false;
  }
  queue.rows.push(...rows);
  return true;
}

async function drainAll(options: WriteOptions): Promise<void> {
  const queue = state();
  while (queue.rows.length > 0 && !queue.halted) {
    const batch = queue.rows.slice(0, DRAIN_BATCH_ROWS);
    await writeUsage(batch, "first-wins", options);
    // Removed only after the commit; a failure leaves the batch at the front for the retry.
    queue.rows.splice(0, batch.length);
  }
}

/**
 * Writes queued rows, up to 1,000 per transaction, until the queue is empty. Calls share one run.
 * @throws The database error; the failing batch stays at the front, and a retry is safe.
 */
export function drain(options: WriteOptions = {}): Promise<void> {
  const queue = state();
  queue.draining ??= drainAll(options).finally(() => {
    queue.draining = null;
  });
  return queue.draining;
}

/** Refuses new batches from now on; used at shutdown. */
export function closeQueue(): void {
  state().closed = true;
}

/** Allows batches again after `closeQueue`. */
export function reopenQueue(): void {
  const queue = state();
  queue.closed = false;
  queue.halted = false;
}

/** Stops a running drain after its current batch; rows left in the queue are lost. */
export function haltDrain(): void {
  state().halted = true;
}

/** @returns Depth, capacity and the number of refused batches since start. */
export function queueStatus(): QueueStatus {
  const queue = state();
  return { depth: queue.rows.length, capacity: QUEUE_CAPACITY, refusedBatches: queue.refusedBatches };
}

/** Test helper: empties the queue and its counters. */
export function resetQueue(): void {
  const queue = state();
  queue.rows = [];
  queue.refusedBatches = 0;
  queue.closed = false;
  queue.halted = false;
}
