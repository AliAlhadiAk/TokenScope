import "server-only";
import type { ReportContext, Source } from "@/lib/contracts";

/** `from` is inclusive, `to` is exclusive. Every query needs a source: there is no "all". */
export type Range = { source: Source; from: Date; to: Date };

export type TokenTotals = { input: number; output: number; cacheRead: number; cacheWrite: number };

export type Totals = {
  requests: number;
  tokens: TokenTotals;
  /** Sum over priced rows only; `null` when nothing in the range is priced. */
  costMicrodollars: number | null;
  pricedCount: number;
  unpricedCount: number;
};

export type Report<T> = { context: ReportContext; data: T };

export const BUCKETS = ["1m", "1h", "1d"] as const;
export type Bucket = (typeof BUCKETS)[number];

export type SeriesPoint = Totals & {
  /** Bucket start, ISO-8601 UTC. */
  bucket: string;
  /** True when the range covers only part of the bucket. */
  partial: boolean;
};

export type ModelTotals = Totals & { model: string | null };

/** The caller asked for something the query cannot answer exactly (too many points, bad limit). */
export class QueryRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "QueryRangeError";
  }
}
