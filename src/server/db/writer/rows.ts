import "server-only";
import type { UsageRow } from "@/lib/contracts";

import type { WriteMode } from "./usage";

/** Tokens that decide which snapshot of a request is the larger one. */
export function totalTokens(row: UsageRow): number {
  const { input, output, cacheRead, cacheWrite } = row.tokens;
  return input + output + cacheRead + cacheWrite;
}

function hasNul(value: string | null): boolean {
  return value !== null && value.includes("\u0000");
}

function isCount(value: number | null): boolean {
  return value === null || Number.isSafeInteger(value);
}

/** False for rows the database or encoder would reject: NUL in text, a bad time, unsafe integers. */
export function isWritable(row: UsageRow): boolean {
  const { tokens, cost } = row;
  if (Number.isNaN(row.eventTime.getTime())) return false;
  if ([row.source, row.eventKey, row.sessionHash, row.model, cost.origin, cost.priceVersion].some(hasNul)) return false;
  return [tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite, tokens.cacheWrite5m, tokens.cacheWrite1h, cost.microdollars].every(isCount);
}

export function rowKey(row: UsageRow): string {
  return `${row.source}\u0000${row.eventKey}`;
}

/**
 * Collapses repeated keys within a batch and orders rows by key, so concurrent
 * writers claim keys in the same order and cannot deadlock.
 * `first-wins` keeps the first occurrence; `keep-largest` keeps the largest, the first on a tie.
 */
export function collapseRows(rows: readonly UsageRow[], mode: WriteMode): UsageRow[] {
  const byKey = new Map<string, UsageRow>();
  for (const row of rows) {
    const key = rowKey(row);
    const existing = byKey.get(key);
    if (!existing || (mode === "keep-largest" && totalTokens(row) > totalTokens(existing))) {
      byKey.set(key, row);
    }
  }
  return [...byKey.values()].sort((a, b) => {
    if (a.source !== b.source) return a.source < b.source ? -1 : 1;
    if (a.eventKey === b.eventKey) return 0;
    return a.eventKey < b.eventKey ? -1 : 1;
  });
}

