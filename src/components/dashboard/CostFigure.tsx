import { coverageText } from "@/components/dashboard/view";
import { formatMicrodollars } from "@/lib/format";

type Props = { microdollars: number | null; pricedCount: number; unpricedCount: number };

/** An estimated dollar figure with its coverage beside it. Null renders `unpriced`, never `$0`. */
export function CostFigure({ microdollars, pricedCount, unpricedCount }: Props): React.JSX.Element {
  return (
    <span>
      <span className="font-semibold tabular-nums">{formatMicrodollars(microdollars)}</span>
      <span className="text-muted-foreground"> · {coverageText(pricedCount, unpricedCount)}</span>
    </span>
  );
}
