import type { BoundsView } from "@/components/dashboard/view";

/** Source and exact UTC bounds of what a panel shows. */
export function Bounds({ source, from, to }: BoundsView): React.JSX.Element {
  return (
    <p className="text-xs text-muted-foreground">
      Source <strong className="font-medium text-foreground">{source}</strong> · {from.slice(0, 16).replace("T", " ")} to{" "}
      {to.slice(0, 16).replace("T", " ")} UTC (end exclusive)
    </p>
  );
}
