import "server-only";

import type { ReportContext } from "@/lib/contracts";
import { ApiError } from "@/server/api/errors";
import { writeUsage } from "@/server/db/writer/usage";
import type { WriteOptions } from "@/server/db/writer/usage";
import { log } from "@/server/log";

import type { PreviewStore, PreviewSummary } from "./store";

export type CommitResult = { context: ReportContext; data: { inserted: number; alreadyKnown: number } };

export function previewContext(summary: PreviewSummary): ReportContext {
  return {
    source: "history",
    from: summary.from,
    to: summary.to,
    pricedCount: summary.pricedCount,
    unpricedCount: summary.unpricedCount,
    estimate: true,
  };
}

/**
 * Imports a preview under `history`, first write wins: a request imported earlier stays as it is.
 * The preview is removed before the write, so two commits of one id import once; a failed write puts it back.
 * @throws ApiError `not_found`, `preview_expired`, or `unavailable` when the write fails (the preview stays).
 */
export async function commitPreview(store: PreviewStore, id: string, options: WriteOptions = {}): Promise<CommitResult> {
  const taken = store.take(id);
  if (taken.kind === "expired") throw new ApiError("preview_expired", "This preview expired. Choose the file again.");
  if (taken.kind === "missing") throw new ApiError("not_found", "Preview not found. Choose the file again.");
  const { preview } = taken;
  try {
    const result = await writeUsage(preview.rows, "first-wins", options);
    log.info("import.committed", { source: "history", rows: result.inserted, count: result.unchanged });
    return { context: previewContext(preview.summary), data: { inserted: result.inserted, alreadyKnown: result.unchanged } };
  } catch (error) {
    store.restore(preview);
    log.error("import.write_failed", { errorCode: "write_failed", reason: error instanceof Error ? error.constructor.name : "non-error" });
    throw new ApiError("unavailable", "The import could not be saved. Some rows may already be saved. Try again in a moment: rows that are already stored are skipped, so retrying is safe.");
  }
}
