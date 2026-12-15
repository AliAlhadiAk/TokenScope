"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }): React.JSX.Element {
  return (
    <main className="mx-auto max-w-5xl px-4 py-6">
      <div role="alert" className="space-y-3 rounded-md border border-destructive p-4">
        <p>The dashboard could not be shown. Your data is unchanged.</p>
        <Button variant="outline" onClick={reset}>
          Retry
        </Button>
      </div>
    </main>
  );
}
