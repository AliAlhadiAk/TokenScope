import "server-only";

import type { UsageRow } from "@/lib/contracts";
import type { SkipReason } from "@/server/ingestion/parsers/transcript";

import { MAX_PREVIEWS, PREVIEW_TTL_MS } from "./limits";

export type ModelCount = { model: string | null; requests: number };

export type PreviewSummary = {
  /** Non-blank lines in the file. */
  records: number;
  /** Distinct requests after grouping snapshots. */
  requests: number;
  from: string;
  /** Exclusive: one millisecond after the latest request. */
  to: string;
  models: ModelCount[];
  pricedCount: number;
  unpricedCount: number;
  /** Extra snapshots of a request that were folded into the largest one. */
  groupedSnapshots: number;
  skipped: Record<SkipReason | "unwritable", number>;
};

/** Usage rows only: nothing else from the file is kept. */
export type StoredPreview = { id: string; rows: readonly UsageRow[]; summary: PreviewSummary; expiresAt: number };

export type TakeResult = { kind: "found"; preview: StoredPreview } | { kind: "expired" } | { kind: "missing" };

/** Expired ids are remembered (ids only) so the person is told "expired", not "unknown". */
const MAX_EXPIRED_IDS = 100;

export type PreviewStore = {
  add(id: string, rows: readonly UsageRow[], summary: PreviewSummary): StoredPreview;
  /** Removes the preview, so a second caller cannot take it too. */
  take(id: string): TakeResult;
  /** Puts a taken preview back with its original expiry, unless it has expired meanwhile. */
  restore(preview: StoredPreview): void;
};

type Options = { now?: () => number; ttlMs?: number; maxPreviews?: number };

export function createPreviewStore(options: Options = {}): PreviewStore {
  const now = options.now ?? Date.now;
  const ttlMs = options.ttlMs ?? PREVIEW_TTL_MS;
  const maxPreviews = options.maxPreviews ?? MAX_PREVIEWS;
  const live = new Map<string, StoredPreview>();
  const expired = new Set<string>();

  const remember = (id: string): void => {
    expired.add(id);
    if (expired.size > MAX_EXPIRED_IDS) {
      const oldest = expired.values().next().value;
      if (oldest !== undefined) expired.delete(oldest);
    }
  };

  const sweep = (): void => {
    for (const [id, preview] of live) {
      if (preview.expiresAt > now()) continue;
      live.delete(id);
      remember(id);
    }
  };

  const trim = (): void => {
    while (live.size > maxPreviews) {
      const oldest = live.keys().next().value;
      if (oldest === undefined) return;
      live.delete(oldest);
    }
  };

  return {
    add(id, rows, summary) {
      sweep();
      const preview = { id, rows, summary, expiresAt: now() + ttlMs };
      live.set(id, preview);
      trim();
      return preview;
    },
    take(id) {
      sweep();
      const preview = live.get(id);
      if (preview) {
        live.delete(id);
        return { kind: "found", preview };
      }
      return expired.has(id) ? { kind: "expired" } : { kind: "missing" };
    },
    restore(preview) {
      sweep();
      if (preview.expiresAt <= now()) {
        remember(preview.id);
        return;
      }
      live.set(preview.id, preview);
      trim();
    },
  };
}

const KEY = Symbol.for("tokenscope.import.previews");
type Holder = { [KEY]?: PreviewStore };

/** One store per process: the preview and commit routes are separate bundles that must share it. */
export function previewStore(): PreviewStore {
  const holder = globalThis as Holder;
  holder[KEY] ??= createPreviewStore();
  return holder[KEY];
}
