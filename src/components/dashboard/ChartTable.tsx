import type { ChartRow } from "@/components/dashboard/chart-rows";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { coverageText } from "@/components/dashboard/view";
import { formatCount, formatMicrodollars } from "@/lib/format";

/** Text alternative to the chart: the same rows, exact values. */
export function ChartTable({ rows }: { rows: readonly ChartRow[] }): React.JSX.Element {
  return (
    <Table aria-label="Usage over time, table alternative">
      <TableHeader>
        <TableRow>
          <TableHead scope="col">Bucket start (UTC)</TableHead>
          <TableHead scope="col">Requests</TableHead>
          <TableHead scope="col">Input</TableHead>
          <TableHead scope="col">Output</TableHead>
          <TableHead scope="col">Cache read</TableHead>
          <TableHead scope="col">Cache write</TableHead>
          <TableHead scope="col">Estimated cost</TableHead>
          <TableHead scope="col">Coverage</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => (
          <TableRow key={row.bucket}>
            <TableCell>
              {row.label}
              {row.partial ? " (partial)" : ""}
            </TableCell>
            <TableCell>{formatCount(row.requests)}</TableCell>
            <TableCell>{formatCount(row.tokens.input)}</TableCell>
            <TableCell>{formatCount(row.tokens.output)}</TableCell>
            <TableCell>{formatCount(row.tokens.cacheRead)}</TableCell>
            <TableCell>{formatCount(row.tokens.cacheWrite)}</TableCell>
            <TableCell>{formatMicrodollars(row.costMicrodollars)}</TableCell>
            <TableCell>{coverageText(row.pricedCount, row.unpricedCount)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
