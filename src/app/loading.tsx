import { PanelSkeleton } from "@/components/dashboard/Panel";

export default function Loading(): React.JSX.Element {
  return (
    <main className="mx-auto max-w-5xl space-y-6 px-4 py-6">
      <PanelSkeleton title="Totals" />
      <PanelSkeleton title="Usage over time" height="h-64" />
      <PanelSkeleton title="Models" />
    </main>
  );
}
