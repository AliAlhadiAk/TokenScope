import Link from "next/link";

import { StatusLine } from "@/components/dashboard/StatusLine";
import { SOURCES } from "@/lib/contracts";
import { PRESETS, formatUtc, viewHref, type DashboardView, type PresetKey } from "@/components/dashboard/view";
import { cn } from "@/lib/utils";

const LINK = "rounded-md border px-3 py-1.5 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const ACTIVE = "bg-primary text-primary-foreground";

const DAY_LENGTH = 10;

function Pick({ href, active, children }: { href: string; active: boolean; children: string }): React.JSX.Element {
  return (
    <Link href={href} aria-current={active ? "true" : undefined} className={cn(LINK, active && ACTIVE)}>
      {children}
    </Link>
  );
}

/** Source and range live in the URL, so every choice is a link and works without scripts. */
export function Header({ view }: { view: DashboardView }): React.JSX.Element {
  const lastDay = new Date(view.to.getTime() - 1).toISOString().slice(0, DAY_LENGTH);
  return (
    <header className="space-y-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h1 className="text-2xl font-semibold">TokenScope</h1>
        <StatusLine />
      </div>
      <nav aria-label="Source" className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Source (never combined)</span>
        {SOURCES.map((source) => (
          <Pick key={source} href={viewHref(view, { source })} active={view.source === source}>
            {source}
          </Pick>
        ))}
      </nav>
      <nav aria-label="Range" className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Range</span>
        {(Object.keys(PRESETS) as PresetKey[]).map((range) => (
          <Pick key={range} href={viewHref(view, { range })} active={view.range === range}>
            {PRESETS[range].label}
          </Pick>
        ))}
      </nav>
      <form action="/" method="get" className="flex flex-wrap items-end gap-2 text-sm">
        <input type="hidden" name="source" value={view.source} />
        <label className="flex flex-col gap-1">
          From (UTC day)
          <input type="date" name="fromDay" defaultValue={view.from.toISOString().slice(0, DAY_LENGTH)} className="h-9 rounded-md border bg-transparent px-2" />
        </label>
        <label className="flex flex-col gap-1">
          To (UTC day, inclusive)
          <input type="date" name="toDay" defaultValue={lastDay} className="h-9 rounded-md border bg-transparent px-2" />
        </label>
        <button type="submit" className={cn(LINK, "h-9")}>
          Apply custom range
        </button>
      </form>
      <p className="text-sm">
        Showing <strong>{formatUtc(view.from)}</strong> to <strong>{formatUtc(view.to)}</strong> (end exclusive). All dollar
        figures are estimates, not invoices.
      </p>
    </header>
  );
}
