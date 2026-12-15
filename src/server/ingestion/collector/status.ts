import "server-only";

import type { ReportContext } from "@/lib/contracts";
import { getPool } from "@/server/db/pool";

import type { Pool } from "./checkpoints";
import type { FileCounts } from "./counts";

export type ScanResult = FileCounts & {
  files: number;
  /** Files or directories that could not be read this scan. */
  fileErrors: number;
  durationMs: number;
  /** False when a shutdown stopped the scan between batches. */
  complete: boolean;
};

type Failure = { at: string; errorCode: string };

export type CollectorState = {
  lastScanAt: string | null;
  lastScan: ScanResult | null;
  lastScanFailure: Failure | null;
  lastRefreshAt: string | null;
  lastRefreshFailure: Failure | null;
};

export type IngestionStatus = {
  /** ISO-8601 UTC time of the last completed scan, or null before the first one. */
  lastScanAt: string | null;
  /** True while some changed range is not yet refreshed into the aggregates. */
  refreshPending: boolean;
  collectorEnabled: boolean;
  collector: CollectorState;
  pendingRefresh: { ranges: number; oldestFrom: string | null };
};

// Next can load instrumentation and route handlers as separate module instances in one process,
// so the state lives on globalThis under a registered symbol instead of in a module variable.
const STATE_KEY = Symbol.for("tokenscope.collector-state");
type StateHolder = { [STATE_KEY]?: CollectorState };

/** @returns The process-wide collector state, created on first use. */
export function collectorState(): CollectorState {
  const holder = globalThis as StateHolder;
  holder[STATE_KEY] ??= {
    lastScanAt: null,
    lastScan: null,
    lastScanFailure: null,
    lastRefreshAt: null,
    lastRefreshFailure: null,
  };
  return holder[STATE_KEY];
}

/** Records a failure by stable code only. */
export function failureAt(errorCode: string): Failure {
  return { at: new Date().toISOString(), errorCode };
}

const PENDING = `
SELECT count(*)::bigint AS ranges, min(from_time) AS oldest_from
FROM pending_refreshes`;

// Coverage of everything the collector has stored, so the status carries the same context as any report.
const COVERAGE = `
SELECT min(event_time) AS first_time, count(cost_microdollars)::bigint AS priced,
       (count(*) - count(cost_microdollars))::bigint AS unpriced
FROM api_requests WHERE source = $1`;

type CoverageRow = { first_time: Date | null; priced: number; unpriced: number };

/**
 * Builds the ingestion status: counts and times only, never file names, paths, or hashes.
 * The context covers every stored `claude-local` row, from the earliest one to now.
 * @param collectorEnabled Whether the collector is configured to run.
 * @returns The status with its `claude-local` context.
 */
export async function readIngestionStatus(
  collectorEnabled: boolean,
  pool: Pool = getPool(),
): Promise<{ context: ReportContext; data: IngestionStatus }> {
  const now = new Date();
  const pending = (await pool.query<{ ranges: number; oldest_from: Date | null }>(PENDING)).rows[0];
  const coverage = (await pool.query<CoverageRow>(COVERAGE, ["claude-local"])).rows[0];
  const state = collectorState();
  const ranges = pending?.ranges ?? 0;
  return {
    context: {
      source: "claude-local",
      from: (coverage?.first_time ?? now).toISOString(),
      to: now.toISOString(),
      pricedCount: coverage?.priced ?? 0,
      unpricedCount: coverage?.unpriced ?? 0,
      estimate: true,
    },
    data: {
      lastScanAt: state.lastScanAt,
      refreshPending: ranges > 0,
      collectorEnabled,
      collector: state,
      pendingRefresh: { ranges, oldestFrom: pending?.oldest_from?.toISOString() ?? null },
    },
  };
}
