"use client";

import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, XAxis, YAxis } from "recharts";

import { ChartTable } from "@/components/dashboard/ChartTable";
import { toChartRows, type ChartRow, type SeriesPointView } from "@/components/dashboard/chart-rows";
import { ChartContainer, ChartLegend, ChartTooltip, type ChartConfig } from "@/components/ui/chart";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { coverageText } from "@/components/dashboard/view";
import { formatCount, formatMicrodollars } from "@/lib/format";

type Mode = "cost" | "tokens";
const MICRODOLLARS_PER_DOLLAR = 1_000_000;

const CONFIG: ChartConfig = {
  cost: { label: "Estimated cost (USD, priced requests)", color: "var(--chart-1)" },
  input: { label: "Input", color: "var(--chart-1)" },
  output: { label: "Output", color: "var(--chart-2)" },
  cacheRead: { label: "Cache read", color: "var(--chart-3)" },
  cacheWrite: { label: "Cache write", color: "var(--chart-4)" },
};

function labelOf(key: string): string {
  return CONFIG[key]?.label ?? key;
}

type TooltipProps = { active?: boolean; payload?: readonly { payload?: ChartRow }[] };

export function RowTooltip({ active, payload }: TooltipProps): React.JSX.Element | null {
  const row = payload?.[0]?.payload;
  if (!active || !row) return null;
  return (
    <div className="rounded-md border bg-popover p-2 text-xs text-popover-foreground shadow-md">
      <p className="font-medium">
        {row.label} UTC{row.partial ? " (partial bucket)" : ""}
      </p>
      <p>Requests: {formatCount(row.requests)}</p>
      <p>
        Tokens: {formatCount(row.totalTokens)} (in {formatCount(row.tokens.input)}, out {formatCount(row.tokens.output)}, cache
        read {formatCount(row.tokens.cacheRead)}, cache write {formatCount(row.tokens.cacheWrite)})
      </p>
      <p>
        Estimated cost: {formatMicrodollars(row.costMicrodollars)} · {coverageText(row.pricedCount, row.unpricedCount)}
      </p>
    </div>
  );
}

function costData(rows: readonly ChartRow[]): (ChartRow & { dollars: number | null })[] {
  return rows.map((row) => ({
    ...row,
    dollars: row.costMicrodollars === null ? null : row.costMicrodollars / MICRODOLLARS_PER_DOLLAR,
  }));
}

function Bars({ rows, mode }: { rows: readonly ChartRow[]; mode: Mode }): React.JSX.Element {
  const partialProps = (row: ChartRow) => ({
    fillOpacity: row.partial ? 0.4 : 1,
    stroke: "var(--foreground)",
    strokeDasharray: row.partial ? "3 2" : undefined,
    strokeWidth: row.partial ? 1 : 0,
  });
  return (
    <BarChart data={mode === "cost" ? costData(rows) : [...rows]} margin={{ left: 8, right: 8 }}>
      <CartesianGrid vertical={false} />
      <XAxis dataKey="label" tickLine={false} minTickGap={32} label={{ value: "Bucket start (UTC)", position: "insideBottom", offset: -4 }} height={44} />
      <YAxis
        width={64}
        tickFormatter={(value: number) => (mode === "cost" ? `$${value}` : formatCount(value))}
        label={{ value: mode === "cost" ? "Estimated USD" : "Tokens", angle: -90, position: "insideLeft" }}
      />
      <ChartTooltip content={<RowTooltip />} />
      {mode === "tokens" ? <ChartLegend /> : null}
      {mode === "cost" ? (
        <Bar dataKey="dollars" name={labelOf("cost")} fill="var(--color-cost)">
          {rows.map((row) => (
            <Cell key={row.bucket} {...partialProps(row)} />
          ))}
        </Bar>
      ) : (
        (["input", "output", "cacheRead", "cacheWrite"] as const).map((key) => (
          <Bar key={key} dataKey={`tokens.${key}`} name={labelOf(key)} stackId="tokens" fill={`var(--color-${key})`}>
            {rows.map((row) => (
              <Cell key={row.bucket} {...partialProps(row)} />
            ))}
          </Bar>
        ))
      )}
    </BarChart>
  );
}

/** Cost or tokens over time. Dashed, faded bars are partial buckets; the table below has the same values. */
export function UsageChart({ points }: { points: readonly SeriesPointView[] }): React.JSX.Element {
  const [mode, setMode] = useState<Mode>("cost");
  const rows = toChartRows(points);
  return (
    <div className="space-y-3">
      <Tabs value={mode} onValueChange={(value) => setMode(value === "tokens" ? "tokens" : "cost")}>
        <TabsList aria-label="Chart metric">
          <TabsTrigger value="cost">Estimated cost</TabsTrigger>
          <TabsTrigger value="tokens">Tokens</TabsTrigger>
        </TabsList>
      </Tabs>
      <ChartContainer config={CONFIG} role="img" aria-label={`Bar chart of ${mode} per bucket; full values in the table below`}>
        <Bars rows={rows} mode={mode} />
      </ChartContainer>
      <p className="text-xs text-muted-foreground">
        Faded, dashed bars are partial buckets at the range edge. Buckets without priced requests show no cost bar.
      </p>
      <details>
        <summary className="cursor-pointer text-sm underline">Show as table</summary>
        <div className="max-h-96 overflow-auto">
          <ChartTable rows={rows} />
        </div>
      </details>
    </div>
  );
}
