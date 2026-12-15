import { Suspense } from "react";

import { Bounds } from "@/components/dashboard/Bounds";
import { Figures } from "@/components/dashboard/Figures";
import { Header } from "@/components/dashboard/Header";
import { ModelsTable } from "@/components/dashboard/ModelsTable";
import { Panel, PanelEmpty, PanelSkeleton } from "@/components/dashboard/Panel";
import { PanelError } from "@/components/dashboard/PanelError";
import { UnpricedModels } from "@/components/dashboard/UnpricedModels";
import { UsageChart } from "@/components/dashboard/UsageChart";
import { emptyHint } from "@/components/dashboard/emptyHint";
import { parseDashboardParams, type DashboardView, type RawParams } from "@/components/dashboard/view";
import { getModelBreakdown, getUnpricedModels } from "@/server/db/queries/models";
import { getSeries } from "@/server/db/queries/series";
import { getSummary } from "@/server/db/queries/summary";
import { log } from "@/server/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MODEL_LIMIT = 50;

type Loaded<T> = { ok: true; value: T } | { ok: false };

/** A failing query becomes a result, so the panel renders its own error with a retry. */
async function load<T>(panel: string, run: () => Promise<T>): Promise<Loaded<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    const reason = error instanceof Error ? error.constructor.name : "non-error";
    log.error("dashboard.panel_failed", { errorCode: `panel_failed_${panel}`, reason });
    return { ok: false };
  }
}

function failed(title: string, what: string): React.JSX.Element {
  return (
    <Panel title={title}>
      <PanelError what={what} />
    </Panel>
  );
}

function rangeOf(view: DashboardView): { source: DashboardView["source"]; from: Date; to: Date } {
  return { source: view.source, from: view.from, to: view.to };
}

async function FiguresPanel({ view }: { view: DashboardView }): Promise<React.JSX.Element> {
  const result = await load("totals", () => getSummary(rangeOf(view)));
  if (!result.ok) return failed("Totals", "totals");
  return <Figures totals={result.value.data} bounds={result.value.context} />;
}

async function ChartPanel({ view }: { view: DashboardView }): Promise<React.JSX.Element> {
  const result = await load("chart", () => getSeries(rangeOf(view)));
  if (!result.ok) return failed("Usage over time", "the usage chart");
  const { context, data } = result.value;
  const empty = data.every((point) => point.requests === 0);
  return (
    <Panel title="Usage over time" description={<Bounds {...context} />}>
      {empty ? <PanelEmpty>{emptyHint(view.source)}</PanelEmpty> : <UsageChart points={data} />}
    </Panel>
  );
}

async function ModelsPanel({ view }: { view: DashboardView }): Promise<React.JSX.Element> {
  const result = await load("models", async () => ({
    models: await getModelBreakdown(rangeOf(view), MODEL_LIMIT),
    unpriced: await getUnpricedModels(rangeOf(view), MODEL_LIMIT),
  }));
  if (!result.ok) return failed("Models", "the model table");
  const { models, unpriced } = result.value;
  return (
    <Panel title="Models" description={<Bounds {...models.context} />}>
      {models.data.length === 0 ? <PanelEmpty>{emptyHint(view.source)}</PanelEmpty> : <ModelsTable rows={models.data} />}
      {models.data.length === MODEL_LIMIT ? (
        <p className="mt-2 text-xs text-muted-foreground">Showing the {MODEL_LIMIT} models with most requests.</p>
      ) : null}
      <UnpricedModels rows={unpriced.data} />
    </Panel>
  );
}

export default async function Home({ searchParams }: { searchParams: Promise<RawParams> }): Promise<React.JSX.Element> {
  const params = await searchParams;
  const view = parseDashboardParams(params, new Date());
  // The key changes with the view, so switching source shows skeletons instead of the previous source's data.
  const key = `${view.source}|${view.from.toISOString()}|${view.to.toISOString()}`;
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <Header view={view} />
      <Suspense key={`f${key}`} fallback={<PanelSkeleton title="Totals" />}>
        <FiguresPanel view={view} />
      </Suspense>
      <Suspense key={`c${key}`} fallback={<PanelSkeleton title="Usage over time" height="h-64" />}>
        <ChartPanel view={view} />
      </Suspense>
      <Suspense key={`m${key}`} fallback={<PanelSkeleton title="Models" />}>
        <ModelsPanel view={view} />
      </Suspense>
    </main>
  );
}
