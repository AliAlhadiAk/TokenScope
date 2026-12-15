import { formatCount } from "@/lib/format";

export type UnpricedRow = { model: string | null; requests: number };

/** Models whose requests have no price, so a missing rate-card entry is visible. */
export function UnpricedModels({ rows }: { rows: readonly UnpricedRow[] }): React.JSX.Element | null {
  if (rows.length === 0) return null;
  return (
    <section aria-label="Unpriced models" className="mt-4 rounded-md border p-3 text-sm">
      <h3 className="font-medium">Unpriced models</h3>
      <ul className="mt-1 list-inside list-disc">
        {rows.map((row) => (
          <li key={row.model ?? "\u0000none"}>
            <span className="font-mono text-xs">{row.model ?? "(no model named)"}</span>: {formatCount(row.requests)} requests
          </li>
        ))}
      </ul>
      <p className="mt-2 text-muted-foreground">Their cost is not in the dollar total. Tokens and request counts include them.</p>
    </section>
  );
}
