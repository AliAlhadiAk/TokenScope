import { beforeEach, describe, expect, it, vi } from "vitest";

const drainMock = vi.hoisted(() => vi.fn<() => Promise<void>>());
const closeMock = vi.hoisted(() => vi.fn<() => void>());
const haltMock = vi.hoisted(() => vi.fn<() => void>());
vi.mock("@/server/ingestion/live/queue", () => ({ drain: drainMock, haltDrain: haltMock, closeQueue: closeMock, reopenQueue: vi.fn() }));

import { DRAIN_INTERVAL_MS, MAX_DRAIN_BACKOFF_MS, nextDrainDelayMs, startLiveDrain, stopLiveDrain } from "@/server/ingestion/live/drain-loop";

describe("live drain loop", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    drainMock.mockReset().mockResolvedValue(undefined);
    closeMock.mockReset();
    haltMock.mockReset();
  });

  it("backs off after failures and stays within the cap", () => {
    expect(nextDrainDelayMs(0)).toBe(DRAIN_INTERVAL_MS);
    expect(nextDrainDelayMs(2)).toBe(4 * DRAIN_INTERVAL_MS);
    expect(nextDrainDelayMs(20)).toBe(MAX_DRAIN_BACKOFF_MS);
  });

  it("refuses new events and drains once more at shutdown", async () => {
    startLiveDrain();
    await vi.waitFor(() => expect(drainMock).toHaveBeenCalled());
    const before = drainMock.mock.calls.length;
    await stopLiveDrain(1_000);
    expect(closeMock).toHaveBeenCalled();
    expect(drainMock.mock.calls.length).toBeGreaterThan(before);
  });

  it("logs a failed drain by code only, never the error text", async () => {
    const lines: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
    drainMock.mockRejectedValue(Object.assign(new Error("synthetic.person@example.invalid req_synthetic_0001"), { code: "ECONNREFUSED" }));
    await stopLiveDrain(1_000);
    const output = lines.join("\n");
    expect(output).toContain("ECONNREFUSED");
    expect(output).not.toContain("synthetic.person");
    expect(output).not.toContain("req_synthetic_0001");
  });

  it("gives up after the timeout when the database does not answer", async () => {
    drainMock.mockReturnValue(new Promise(() => undefined));
    await stopLiveDrain(20);
    expect(drainMock).toHaveBeenCalled();
    expect(haltMock).toHaveBeenCalledTimes(1);
  });
});
