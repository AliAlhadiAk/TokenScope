"use client";

import { useState } from "react";

import { CostFigure } from "@/components/dashboard/CostFigure";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { totalTokens, type TotalsView } from "@/components/dashboard/view";
import { formatCount } from "@/lib/format";

export type ModelRowView = TotalsView & { model: string | null };

type SortKey = "model" | "requests" | "tokens" | "cost";
type Direction = "ascending" | "descending";

const COLUMNS: readonly { key: SortKey; label: string; numeric: boolean }[] = [
  { key: "model", label: "Model", numeric: false },
  { key: "requests", label: "Requests", numeric: true },
  { key: "tokens", label: "Tokens (all)", numeric: true },
  { key: "cost", label: "Estimated cost · coverage", numeric: true },
];

function label(row: ModelRowView): string {
  return row.model ?? "(no model named)";
}

function compare(a: ModelRowView, b: ModelRowView, key: SortKey): number {
  if (key === "model") return label(a).localeCompare(label(b));
  if (key === "requests") return a.requests - b.requests;
  if (key === "tokens") return totalTokens(a.tokens) - totalTokens(b.tokens);
  return (a.costMicrodollars ?? -1) - (b.costMicrodollars ?? -1);
}

export function sortModels(rows: readonly ModelRowView[], key: SortKey, direction: Direction): ModelRowView[] {
  const sign = direction === "ascending" ? 1 : -1;
  return [...rows].sort((a, b) => sign * compare(a, b, key));
}

export function ModelsTable({ rows }: { rows: readonly ModelRowView[] }): React.JSX.Element {
  const [sort, setSort] = useState<{ key: SortKey; direction: Direction }>({ key: "requests", direction: "descending" });
  const sorted = sortModels(rows, sort.key, sort.direction);
  const toggle = (key: SortKey): void =>
    setSort((current) => ({
      key,
      direction: current.key === key && current.direction === "descending" ? "ascending" : "descending",
    }));
  return (
    <div className="max-h-96 overflow-auto">
      <Table aria-label="Usage by model">
        <TableHeader className="sticky top-0 bg-card">
          <TableRow>
            {COLUMNS.map((column) => (
              <TableHead key={column.key} scope="col" aria-sort={sort.key === column.key ? sort.direction : "none"}>
                <button
                  type="button"
                  className="rounded-sm underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  onClick={() => toggle(column.key)}
                >
                  {column.label}
                </button>
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {sorted.map((row) => (
            <TableRow key={row.model ?? "\u0000none"}>
              <TableCell className="font-mono text-xs">{label(row)}</TableCell>
              <TableCell className="tabular-nums">{formatCount(row.requests)}</TableCell>
              <TableCell className="tabular-nums">{formatCount(totalTokens(row.tokens))}</TableCell>
              <TableCell>
                <CostFigure microdollars={row.costMicrodollars} pricedCount={row.pricedCount} unpricedCount={row.unpricedCount} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}
