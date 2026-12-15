import { totalTokens, type TotalsView } from "@/components/dashboard/view";

export type SeriesPointView = TotalsView & { bucket: string; partial: boolean };

export type ChartRow = TotalsView & {
  bucket: string;
  /** UTC label such as `2026-03-10 12:00`. */
  label: string;
  partial: boolean;
  totalTokens: number;
};

/** The one place chart and table values are derived, so the two cannot disagree. */
export function toChartRows(points: readonly SeriesPointView[]): ChartRow[] {
  return points.map((point) => ({
    ...point,
    label: point.bucket.slice(0, 16).replace("T", " "),
    totalTokens: totalTokens(point.tokens),
  }));
}
