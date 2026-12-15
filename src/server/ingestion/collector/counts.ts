import "server-only";

import type { WriteResult } from "@/server/db/writer/usage";
import { SKIP_REASONS } from "@/server/ingestion/parsers/transcript";
import type { SkipReason } from "@/server/ingestion/parsers/transcript";

/** Counts only: nothing here can identify a file, a path, or a session. */
export type FileCounts = {
  lines: number;
  inserted: number;
  updated: number;
  unchanged: number;
  /** Rows the writer refused (for example a NUL in the model name). */
  writeSkipped: number;
  restarted: number;
  skipped: Record<SkipReason, number>;
};

export function emptySkips(): Record<SkipReason, number> {
  return Object.fromEntries(SKIP_REASONS.map((reason) => [reason, 0])) as Record<SkipReason, number>;
}

export function emptyCounts(): FileCounts {
  return { lines: 0, inserted: 0, updated: 0, unchanged: 0, writeSkipped: 0, restarted: 0, skipped: emptySkips() };
}

export function addCounts(total: FileCounts, write: WriteResult): void {
  total.inserted += write.inserted;
  total.updated += write.updated;
  total.unchanged += write.unchanged;
  total.writeSkipped += write.skipped;
}

export function mergeCounts(total: FileCounts, file: FileCounts): void {
  total.lines += file.lines;
  total.inserted += file.inserted;
  total.updated += file.updated;
  total.unchanged += file.unchanged;
  total.writeSkipped += file.writeSkipped;
  total.restarted += file.restarted;
  for (const reason of SKIP_REASONS) total.skipped[reason] += file.skipped[reason];
}
