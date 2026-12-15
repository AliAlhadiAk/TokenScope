import { beforeEach, describe, expect, it, vi } from "vitest";

import { makeUsageRow } from "@/../tests/factories/usage";

const write = vi.hoisted(() => vi.fn<(rows: unknown[], mode: string) => Promise<unknown>>());
vi.mock("@/server/db/writer/usage", () => ({ writeUsage: write }));

import { QUEUE_CAPACITY, drain, enqueue, haltDrain, queueStatus, resetQueue } from "@/server/ingestion/live/queue";

const rows = (n: number, from = 0) => Array.from({ length: n }, (_, i) => makeUsageRow({ eventKey: `k${from + i}` }));

describe("live queue", () => {
  beforeEach(() => {
    resetQueue();
    write.mockReset().mockResolvedValue({});
  });

  it("refuses a batch that does not fit, whole, and accepts it after a drain", async () => {
    expect(enqueue(rows(QUEUE_CAPACITY - 1))).toBe(true);
    expect(enqueue(rows(2))).toBe(false);
    expect(queueStatus()).toEqual({ depth: QUEUE_CAPACITY - 1, capacity: QUEUE_CAPACITY, refusedBatches: 1 });
    await drain();
    expect(queueStatus().depth).toBe(0);
    expect(enqueue(rows(2))).toBe(true);
  });

  it("writes at most 1,000 rows per call, first-wins", async () => {
    enqueue(rows(2_500));
    await drain();
    expect(write.mock.calls.map((call) => call[0]?.length)).toEqual([1000, 1000, 500]);
    expect(write.mock.calls.every((call) => call[1] === "first-wins")).toBe(true);
  });

  it("starts no further write once halted after the shutdown timeout", async () => {
    enqueue(rows(2_500));
    write.mockImplementationOnce(() => {
      haltDrain();
      return Promise.resolve({});
    });
    await drain();
    expect(write).toHaveBeenCalledTimes(1);
    expect(queueStatus().depth).toBe(1_500);
  });

  it("keeps a failed batch at the front and writes it first on retry", async () => {
    enqueue(rows(3));
    write.mockRejectedValueOnce(new Error("down"));
    await expect(drain()).rejects.toThrow("down");
    enqueue(rows(1, 3));
    expect(queueStatus().depth).toBe(4);
    await drain();
    const keys = (write.mock.calls[1]?.[0] as { eventKey: string }[]).map((row) => row.eventKey);
    expect(keys).toEqual(["k0", "k1", "k2", "k3"]);
  });
});
