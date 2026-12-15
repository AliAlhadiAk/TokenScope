import "server-only";

import { getPool } from "@/server/db/pool";
import { SKIP_REASONS } from "@/server/ingestion/parsers/transcript";
import { log } from "@/server/log";

import { loadCheckpoints } from "./checkpoints";
import type { Pool } from "./checkpoints";
import { emptyCounts, mergeCounts } from "./counts";
import { discoverTranscripts } from "./discover";
import { scanFile } from "./scan-file";
import { collectorState } from "./status";
import type { ScanResult } from "./status";

export type { ScanResult } from "./status";

export type ScanOptions = {
  /** Defaults to the shared pool. Tests pass their own. */
  pool?: Pool;
  /** Defaults to the current time; decides which records are too far in the future. */
  now?: Date;
  /** Aborting stops the scan after the batch in progress has committed. */
  signal?: AbortSignal;
};

/** File system errors carry `syscall`; database errors do not, and those must fail the scan. */
function isFileError(error: unknown): error is Error & { code?: string } {
  return error instanceof Error && typeof (error as { syscall?: unknown }).syscall === "string";
}

function logResult(result: ScanResult): void {
  log.info("collector.scan", {
    source: "claude-local",
    count: result.files,
    rows: result.inserted + result.updated,
    durationMs: result.durationMs,
    ok: result.complete,
  });
  for (const reason of SKIP_REASONS) {
    const count = result.skipped[reason];
    if (count > 0) log.info("collector.skipped", { source: "claude-local", reason, count });
  }
  if (result.fileErrors > 0) log.warn("collector.file_errors", { source: "claude-local", count: result.fileErrors });
}

/**
 * Reads every `.jsonl` file under `root` from its checkpoint and stores new usage under `claude-local`.
 * Repeated scans, copied files and replaced files never add a request twice.
 * @param root The folder of Claude Code session transcripts, opened read-only.
 * @param options Pool, clock and abort signal overrides.
 * @returns Counts only, never paths or file names.
 * @throws A database error; the scan is safe to retry because checkpoints follow committed rows.
 */
export async function scanOnce(root: string, options: ScanOptions = {}): Promise<ScanResult> {
  const startedAt = Date.now();
  const pool = options.pool ?? getPool();
  const context = { pool, now: options.now ?? new Date(), ...(options.signal ? { signal: options.signal } : {}) };
  const { files, unreadableDirectories } = await discoverTranscripts(root);
  const checkpoints = await loadCheckpoints(pool);
  const totals = emptyCounts();
  let fileErrors = unreadableDirectories;
  let complete = true;

  for (const file of files) {
    if (options.signal?.aborted) {
      complete = false;
      break;
    }
    try {
      mergeCounts(totals, await scanFile(context, file, checkpoints.get(file.fileHash)));
    } catch (error) {
      if (!isFileError(error)) throw error;
      fileErrors += 1;
    }
  }

  const result: ScanResult = { ...totals, files: files.length, fileErrors, durationMs: Date.now() - startedAt, complete };
  const state = collectorState();
  state.lastScanAt = new Date().toISOString();
  state.lastScan = result;
  logResult(result);
  return result;
}
