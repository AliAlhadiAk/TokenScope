"use client";

import { useEffect, useState } from "react";
import { z } from "zod";

const POLL_MS = 15_000;
const STATUS_URL = "/api/ingestion/status";

const statusSchema = z.object({
  data: z.object({
    lastScanAt: z.string().nullable().optional(),
    refreshPending: z.boolean().optional(),
  }),
});

type State = { kind: "loading" } | { kind: "unavailable" } | { kind: "ok"; lastScanAt: string | null; pending: boolean };

export function describeStatus(state: State): string {
  if (state.kind === "loading") return "Checking collector status";
  if (state.kind === "unavailable") return "Collector status unavailable";
  const scan = state.lastScanAt === null ? "no scan yet" : `last scan ${state.lastScanAt.slice(0, 19).replace("T", " ")} UTC`;
  return state.pending ? `${scan} · Totals are updating` : scan;
}

async function fetchStatus(signal: AbortSignal): Promise<State> {
  try {
    const response = await fetch(STATUS_URL, { signal, cache: "no-store" });
    if (!response.ok) return { kind: "unavailable" };
    const parsed = statusSchema.safeParse(await response.json());
    if (!parsed.success) return { kind: "unavailable" };
    return { kind: "ok", lastScanAt: parsed.data.data.lastScanAt ?? null, pending: parsed.data.data.refreshPending === true };
  } catch {
    return { kind: "unavailable" };
  }
}

/** The only browser fetch on the page; it talks to this app only. */
export function StatusLine(): React.JSX.Element {
  const [state, setState] = useState<State>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    const poll = (): void => {
      void fetchStatus(controller.signal).then((next) => {
        if (!controller.signal.aborted) setState(next);
      });
    };
    poll();
    const timer = setInterval(poll, POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, []);
  return (
    <p role="status" className="text-xs text-muted-foreground">
      {describeStatus(state)}
    </p>
  );
}
