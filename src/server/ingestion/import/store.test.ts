import { describe, expect, it } from "vitest";

import { makeUsageRow } from "@/../tests/factories/usage";

import { createPreviewStore } from "./store";
import type { PreviewSummary } from "./store";

const SUMMARY: PreviewSummary = {
  records: 1,
  requests: 1,
  from: "2026-01-15T12:00:00.000Z",
  to: "2026-01-15T12:00:00.001Z",
  models: [],
  pricedCount: 0,
  unpricedCount: 1,
  groupedSnapshots: 0,
  skipped: {} as PreviewSummary["skipped"],
};
const MINUTE = 60_000;

function setup(): { clock: { ms: number }; store: ReturnType<typeof createPreviewStore> } {
  const clock = { ms: 1_000_000 };
  return { clock, store: createPreviewStore({ now: () => clock.ms }) };
}

describe("preview store", () => {
  it("serves a preview until ten minutes pass, then says it expired", () => {
    const { clock, store } = setup();
    store.add("a", [makeUsageRow()], SUMMARY);

    clock.ms += 10 * MINUTE - 1;
    expect(store.take("a").kind).toBe("found");

    store.add("b", [makeUsageRow()], SUMMARY);
    clock.ms += 10 * MINUTE;
    expect(store.take("b").kind).toBe("expired");
    expect(store.take("never-seen").kind).toBe("missing");
  });

  it("drops the oldest of six previews", () => {
    const { store } = setup();
    for (const id of ["1", "2", "3", "4", "5", "6"]) store.add(id, [makeUsageRow()], SUMMARY);

    expect(store.take("1").kind).toBe("missing");
    expect(store.take("2").kind).toBe("found");
    expect(store.take("6").kind).toBe("found");
  });

  it("hands a preview to one taker only", () => {
    const { store } = setup();
    store.add("a", [makeUsageRow()], SUMMARY);

    expect([store.take("a").kind, store.take("a").kind]).toEqual(["found", "missing"]);
  });

  it("restores a taken preview with its original expiry", () => {
    const { clock, store } = setup();
    const added = store.add("a", [makeUsageRow()], SUMMARY);
    const taken = store.take("a");
    if (taken.kind !== "found") throw new Error("expected a preview");

    clock.ms += 5 * MINUTE;
    store.restore(taken.preview);
    expect(store.take("a")).toMatchObject({ kind: "found", preview: { expiresAt: added.expiresAt } });
  });
});
