import "server-only";
import { z } from "zod";

import { sourceSchema } from "@/lib/contracts";
import { ApiError } from "@/server/api/errors";
import { rangeSchema } from "@/server/api/schemas";
import type { Range } from "@/server/db/queries/types";

export const MAX_ROWS = 500;
export const DEFAULT_BREAKDOWN_LIMIT = 50;
export const MIN_SPIKE_THRESHOLD = 1.5;
export const MAX_SPIKE_THRESHOLD = 10;
export const DEFAULT_SPIKE_THRESHOLD = 3;
export const MIN_SPIKE_BUCKETS = 5;

export const REPORT_NAMES = ["unpriced_models", "token_mix", "busiest_hours"] as const;

/** Bounded strings: free text never reaches SQL, and a long one is rejected before it is echoed anywhere. */
const timeField = z.string().max(40);

const base = { source: sourceSchema, from: timeField, to: timeField };

export const breakdownInput = z.strictObject({
  ...base,
  limit: z.number().int().min(1).max(MAX_ROWS).default(DEFAULT_BREAKDOWN_LIMIT),
});
export const dailyInput = z.strictObject(base);
export const spikesInput = z.strictObject({
  ...base,
  bucket: z.enum(["hour", "day"]).default("day"),
  threshold: z.number().min(MIN_SPIKE_THRESHOLD).max(MAX_SPIKE_THRESHOLD).default(DEFAULT_SPIKE_THRESHOLD),
});
export const reportInput = z.strictObject({ ...base, report: z.enum(REPORT_NAMES) });

/**
 * Validates the shared time range: UTC instants, from before to, bounded span.
 * @throws ApiError `invalid_request`.
 */
export function toRange(input: { source: Range["source"]; from: string; to: string }): Range {
  const parsed = rangeSchema.safeParse({ from: input.from, to: input.to });
  if (!parsed.success) {
    throw new ApiError("invalid_request", parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  return { source: input.source, from: new Date(parsed.data.from), to: new Date(parsed.data.to) };
}
