import { describe, expect, it } from "vitest";

import { withEarliestTimes } from "@/server/ingestion/collector/scan-file";

import { makeTokens, makeUsageRow } from "@/../tests/factories/usage";

describe("withEarliestTimes", () => {
  it("gives every snapshot of a request the earliest time in the batch, whatever their order", () => {
    const late = makeUsageRow({ eventKey: "k", eventTime: new Date("2026-01-15T10:00:07Z"), tokens: makeTokens({ output: 90 }) });
    const early = makeUsageRow({ eventKey: "k", eventTime: new Date("2026-01-15T10:00:05Z"), tokens: makeTokens({ output: 10 }) });
    const other = makeUsageRow({ eventKey: "j", eventTime: new Date("2026-01-15T11:00:00Z") });

    const rows = withEarliestTimes([late, early, other]);

    expect(rows.map((row) => row.eventTime.toISOString())).toEqual([
      "2026-01-15T10:00:05.000Z",
      "2026-01-15T10:00:05.000Z",
      "2026-01-15T11:00:00.000Z",
    ]);
    expect(rows[0]?.tokens.output).toBe(90);
  });

  it("never takes the time of a row the writer would refuse", () => {
    const valid = makeUsageRow({ eventKey: "k", eventTime: new Date("2026-01-15T10:00:05Z") });
    const outOfRange = makeUsageRow({ eventKey: "k", eventTime: new Date("0000-01-01T00:00:00Z") });

    const rows = withEarliestTimes([valid, outOfRange]);

    expect(rows[0]?.eventTime.toISOString()).toBe("2026-01-15T10:00:05.000Z");
    expect(rows[1]?.eventTime.getTime()).toBe(outOfRange.eventTime.getTime());
  });
});
