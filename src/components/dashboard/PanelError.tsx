"use client";

import { useRouter } from "next/navigation";

import { Button } from "@/components/ui/button";

/** A failed panel says so and offers a retry; it is never blank. */
export function PanelError({ what }: { what: string }): React.JSX.Element {
  const router = useRouter();
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-md border border-destructive p-4 text-sm">
      <span>Could not load {what}. Totals are unchanged in the database.</span>
      <Button variant="outline" size="sm" onClick={() => router.refresh()}>
        Retry
      </Button>
    </div>
  );
}
