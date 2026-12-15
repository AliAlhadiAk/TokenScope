import { sourceSchema, type Source } from "@/lib/contracts";

export const DEFAULT_SOURCE: Source = "claude-local";
export const DEFAULT_RANGE = "7d";
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;
const MAX_CUSTOM_DAYS = 400;

export const PRESETS = {
  "24h": { label: "24 hours", ms: 24 * MS_PER_HOUR },
  "7d": { label: "7 days", ms: 7 * MS_PER_DAY },
  "30d": { label: "30 days", ms: 30 * MS_PER_DAY },
  "90d": { label: "90 days", ms: 90 * MS_PER_DAY },
} as const;
export type PresetKey = keyof typeof PRESETS;

export type DashboardView = {
  source: Source;
  /** A preset key, or `custom` when `from` and `to` came from the URL. */
  range: PresetKey | "custom";
  /** Inclusive UTC instant. */
  from: Date;
  /** Exclusive UTC instant. */
  to: Date;
};

export type RawParams = Record<string, string | string[] | undefined>;

function single(value: string | string[] | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function isPreset(value: string | undefined): value is PresetKey {
  return value !== undefined && Object.hasOwn(PRESETS, value);
}

function parseInstant(value: string | undefined): Date | undefined {
  if (value === undefined || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?Z$/.test(value)) return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/** Whole UTC days from the no-script form; the end day is inclusive, so the range ends at the next midnight. */
function parseDays(params: RawParams): { from: Date | undefined; to: Date | undefined } {
  const day = (value: string | undefined): Date | undefined =>
    value !== undefined && /^\d{4}-\d{2}-\d{2}$/.test(value) ? parseInstant(`${value}T00:00Z`) : undefined;
  const last = day(single(params.toDay));
  return { from: day(single(params.fromDay)), to: last && new Date(last.getTime() + MS_PER_DAY) };
}

function parseCustom(params: RawParams): { from: Date; to: Date } | undefined {
  const days = parseDays(params);
  const from = parseInstant(single(params.from)) ?? days.from;
  const to = parseInstant(single(params.to)) ?? days.to;
  if (!from || !to || from >= to) return undefined;
  return to.getTime() - from.getTime() <= MAX_CUSTOM_DAYS * MS_PER_DAY ? { from, to } : undefined;
}

/**
 * Reads the URL state. A missing or invalid value falls back to the default, never to an error.
 * Presets end at `now` rounded down to the minute so a view is stable while it renders.
 */
export function parseDashboardParams(params: RawParams, now: Date): DashboardView {
  const parsedSource = sourceSchema.safeParse(single(params.source));
  const source = parsedSource.success ? parsedSource.data : DEFAULT_SOURCE;
  const custom = parseCustom(params);
  if (custom) return { source, range: "custom", ...custom };
  const requested = single(params.range);
  const range: PresetKey = isPreset(requested) ? requested : DEFAULT_RANGE;
  const to = new Date(Math.floor(now.getTime() / MS_PER_MINUTE) * MS_PER_MINUTE);
  return { source, range, from: new Date(to.getTime() - PRESETS[range].ms), to };
}

/** The URL for a view with one source, keeping the range the user chose. */
export function viewHref(view: DashboardView, change: { source?: Source; range?: PresetKey }): string {
  const query = new URLSearchParams({ source: change.source ?? view.source });
  if (change.range === undefined && view.range === "custom") {
    query.set("from", view.from.toISOString());
    query.set("to", view.to.toISOString());
  } else {
    query.set("range", change.range ?? view.range);
  }
  return `/?${query.toString()}`;
}

export function formatUtc(date: Date): string {
  return `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;
}

export function coverageText(pricedCount: number, unpricedCount: number): string {
  return `${pricedCount} of ${pricedCount + unpricedCount} priced`;
}

/** Client-safe shape of the server totals, so client components never import server-only modules. */
export type TotalsView = {
  requests: number;
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  costMicrodollars: number | null;
  pricedCount: number;
  unpricedCount: number;
};

export type BoundsView = { source: Source; from: string; to: string };

export function totalTokens(tokens: TotalsView["tokens"]): number {
  return tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
}
