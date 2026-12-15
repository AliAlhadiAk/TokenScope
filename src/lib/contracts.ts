import { z } from "zod";

export const SOURCES = ["live", "claude-local", "history", "demo"] as const;
export const sourceSchema = z.enum(SOURCES);
export type Source = z.infer<typeof sourceSchema>;

export type TokenCounts = {
  input: number;
  output: number;
  cacheRead: number;
  /** Total cache-write tokens, whatever their duration. */
  cacheWrite: number;
  /** Null when the record does not say. */
  cacheWrite5m: number | null;
  cacheWrite1h: number | null;
};

export type PricingModifier = "batch" | "priority" | "fast" | "web-search" | "unknown";

/** What every parser returns. */
export type UsageRecord = {
  eventKey: string;
  eventTime: Date;
  sessionHash: string | null;
  model: string | null;
  tokens: TokenCounts;
  reportedCostMicrodollars: number | null;
  /** Anything that changes the standard price. */
  pricingModifiers: readonly PricingModifier[];
};

export type Cost =
  | { microdollars: number; origin: "reported"; priceVersion: null }
  | { microdollars: number; origin: "rate-card"; priceVersion: string }
  | { microdollars: null; origin: null; priceVersion: null };

/** What the writer stores. */
export type UsageRow = Omit<UsageRecord, "reportedCostMicrodollars" | "pricingModifiers"> & {
  source: Source;
  cost: Cost;
};

export type ReportContext = {
  source: Source;
  from: string;
  to: string;
  pricedCount: number;
  unpricedCount: number;
  estimate: true;
};
