import "server-only";

import type { Source, UsageRecord, UsageRow } from "@/lib/contracts";
import { priceUsage } from "@/server/pricing";

/**
 * Prices a parsed record and labels it with its source, copying named fields only.
 * @param record A parsed usage record.
 * @param source The one source this row belongs to.
 * @returns The row the writer stores; cost is `null` when it cannot be priced for certain.
 */
export function toUsageRow(record: UsageRecord, source: Source): UsageRow {
  return {
    source,
    eventKey: record.eventKey,
    eventTime: record.eventTime,
    sessionHash: record.sessionHash,
    model: record.model,
    tokens: {
      input: record.tokens.input,
      output: record.tokens.output,
      cacheRead: record.tokens.cacheRead,
      cacheWrite: record.tokens.cacheWrite,
      cacheWrite5m: record.tokens.cacheWrite5m,
      cacheWrite1h: record.tokens.cacheWrite1h,
    },
    cost: priceUsage(record),
  };
}
