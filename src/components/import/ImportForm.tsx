"use client";

import Link from "next/link";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { formatCount } from "@/lib/format";

import { commitImport, uploadPreview } from "./api";
import type { Committed, Preview } from "./api";
import { PreviewView } from "./PreviewView";

type State =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "preview"; preview: Preview; committing: boolean }
  | { kind: "done"; result: Committed };

export function ImportForm(): React.JSX.Element {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | undefined): Promise<void> {
    if (!file) return;
    setError(null);
    setState({ kind: "working" });
    const outcome = await uploadPreview(file);
    if (outcome.ok) setState({ kind: "preview", preview: outcome.value, committing: false });
    else {
      setError(outcome.message);
      setState({ kind: "idle" });
    }
  }

  async function onCommit(preview: Preview): Promise<void> {
    setError(null);
    setState({ kind: "preview", preview, committing: true });
    const outcome = await commitImport(preview.previewId);
    if (outcome.ok) {
      setState({ kind: "done", result: outcome.value });
      return;
    }
    setError(outcome.message);
    // A failed write keeps the preview on the server, so a retry needs no new upload.
    setState(outcome.retryable ? { kind: "preview", preview, committing: false } : { kind: "idle" });
  }

  return (
    <div className="space-y-4">
      {error ? (
        <p role="alert" className="rounded-md border border-destructive p-3 text-sm">
          {error}
        </p>
      ) : null}
      {state.kind === "idle" || state.kind === "working" ? (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Session file (.jsonl)</span>
          <input
            type="file"
            accept=".jsonl,.ndjson,application/x-ndjson"
            disabled={state.kind === "working"}
            onChange={(event) => void onFile(event.target.files?.[0])}
            className="block w-full text-sm"
          />
          {state.kind === "working" ? <span role="status">Reading the file</span> : null}
        </label>
      ) : null}
      {state.kind === "preview" ? (
        <PreviewView
          preview={state.preview}
          busy={state.committing}
          onCommit={() => void onCommit(state.preview)}
          onCancel={() => setState({ kind: "idle" })}
        />
      ) : null}
      {state.kind === "done" ? (
        <div role="status" className="space-y-2 rounded-md border p-4 text-sm">
          <p>
            Imported {formatCount(state.result.inserted)} requests. {formatCount(state.result.alreadyKnown)} were already imported and were
            left as they are.
          </p>
          <p>Totals can take a moment to update.</p>
          <Button asChild variant="outline" size="sm">
            <Link href="/?source=history">View the history source</Link>
          </Button>
        </div>
      ) : null}
    </div>
  );
}
