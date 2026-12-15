import { Bounds } from "@/components/dashboard/Bounds";
import { CostFigure } from "@/components/dashboard/CostFigure";
import { Panel, PanelEmpty } from "@/components/dashboard/Panel";
import { emptyHint } from "@/components/dashboard/emptyHint";
import type { BoundsView, TotalsView } from "@/components/dashboard/view";
import { formatCount } from "@/lib/format";

const TOKEN_LABELS = [
  ["input", "Input"],
  ["output", "Output"],
  ["cacheRead", "Cache read"],
  ["cacheWrite", "Cache write"],
] as const;

export function Figures({ totals, bounds }: { totals: TotalsView; bounds: BoundsView }): React.JSX.Element {
  return (
    <Panel title="Totals" description={<Bounds {...bounds} />}>
      {totals.requests === 0 ? (
        <PanelEmpty>{emptyHint(bounds.source)}</PanelEmpty>
      ) : (
        <dl className="grid gap-4 sm:grid-cols-3">
          <div>
            <dt className="text-sm text-muted-foreground">Requests (all, priced or not)</dt>
            <dd className="text-2xl font-semibold tabular-nums">{formatCount(totals.requests)}</dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Tokens by type (all requests)</dt>
            <dd>
              <ul className="text-sm tabular-nums">
                {TOKEN_LABELS.map(([key, label]) => (
                  <li key={key}>
                    {label}: {formatCount(totals.tokens[key])}
                  </li>
                ))}
              </ul>
            </dd>
          </div>
          <div>
            <dt className="text-sm text-muted-foreground">Estimated cost (priced requests only)</dt>
            <dd className="text-2xl">
              <CostFigure
                microdollars={totals.costMicrodollars}
                pricedCount={totals.pricedCount}
                unpricedCount={totals.unpricedCount}
              />
            </dd>
          </div>
        </dl>
      )}
    </Panel>
  );
}
