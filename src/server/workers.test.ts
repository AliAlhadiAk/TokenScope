import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type * as TimersModule from "node:timers/promises";

const mocks = vi.hoisted(() => ({
  scanOnce: vi.fn<(root: string, options: { signal?: AbortSignal }) => Promise<unknown>>(),
  refreshPending: vi.fn<(now: Date) => Promise<unknown>>(),
  closePool: vi.fn<() => Promise<void>>(),
  migrate: vi.fn<() => Promise<unknown>>(),
  delay: vi.fn<(ms: number, value?: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>>(),
  realDelay: null as null | ((ms: number, value?: unknown, options?: { signal?: AbortSignal }) => Promise<unknown>),
  enabled: true,
  closeQueue: vi.fn<() => void>(),
  startLiveDrain: vi.fn<() => void>(),
  stopLiveDrain: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/server/ingestion/live/queue", () => ({ closeQueue: mocks.closeQueue }));
vi.mock("@/server/ingestion/live/drain-loop", () => ({
  startLiveDrain: mocks.startLiveDrain,
  stopLiveDrain: mocks.stopLiveDrain,
}));

vi.mock("@/server/ingestion/collector", () => ({ scanOnce: mocks.scanOnce }));
vi.mock("@/server/db/writer/refresh", () => ({ refreshPending: mocks.refreshPending }));
vi.mock("@/server/db/pool", () => ({ closePool: mocks.closePool }));
vi.mock("@/server/db/migrate", () => ({ migrate: mocks.migrate }));
vi.mock("node:timers/promises", async (original) => {
  const actual = await original<typeof TimersModule>();
  mocks.realDelay = actual.setTimeout;
  return { ...actual, default: { ...actual, setTimeout: mocks.delay }, setTimeout: mocks.delay };
});
vi.mock("@/server/env", () => ({
  getEnv: () => ({ LocalUsage__Enabled: mocks.enabled, LocalUsage__ClaudePath: "/synthetic/root" }),
}));

import {
  MAX_BACKOFF_MS,
  POLL_INTERVAL_MS,
  migrateThenStartWorkers,
  nextDelayMs,
  startWorkers,
  stopWorkers,
} from "@/server/workers";

async function until(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200 && !check(); attempt += 1) await new Promise((resolve) => setTimeout(resolve, 5));
  if (!check()) throw new Error("condition not reached");
}

describe("workers", () => {
  let errorSpy: { mock: { calls: unknown[][] } };
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.enabled = true;
    mocks.closeQueue.mockReset();
    mocks.startLiveDrain.mockReset();
    mocks.stopLiveDrain.mockReset().mockResolvedValue(undefined);
    mocks.scanOnce.mockReset().mockResolvedValue({});
    mocks.refreshPending.mockReset().mockResolvedValue({ refreshed: false });
    mocks.closePool.mockReset().mockResolvedValue(undefined);
    mocks.migrate.mockReset().mockResolvedValue({ applied: [] });
    mocks.delay.mockReset().mockImplementation((ms, value, options) => mocks.realDelay?.(ms, value, options) ?? Promise.resolve());
  });

  afterEach(async () => {
    await stopWorkers();
    vi.restoreAllMocks();
  });

  it("starts the live drain with the workers and drains it before the pool closes", async () => {
    startWorkers();
    expect(mocks.startLiveDrain).toHaveBeenCalledTimes(1);
    await stopWorkers();
    expect(mocks.stopLiveDrain).toHaveBeenCalledTimes(1);
    const drained = mocks.stopLiveDrain.mock.invocationCallOrder[0] ?? 0;
    expect(drained).toBeLessThan(mocks.closePool.mock.invocationCallOrder[0] ?? 0);
  });

  it("closes the queue first and drains the live queue while the collector is still stopping", async () => {
    let finishScan: () => void = () => undefined;
    mocks.scanOnce.mockImplementationOnce(() => new Promise((resolve) => (finishScan = () => resolve({}))));
    startWorkers();
    await until(() => mocks.scanOnce.mock.calls.length > 0);

    const stopping = stopWorkers();
    await until(() => mocks.stopLiveDrain.mock.calls.length > 0);
    expect(mocks.closeQueue.mock.invocationCallOrder[0]).toBeLessThan(mocks.stopLiveDrain.mock.invocationCallOrder[0] ?? 0);
    expect(mocks.closePool).not.toHaveBeenCalled();

    finishScan();
    await stopping;
    expect(mocks.closePool).toHaveBeenCalledTimes(1);
  });

  it("starts one loop when called twice", async () => {
    startWorkers();
    startWorkers();
    await until(() => mocks.refreshPending.mock.calls.length > 0);

    await stopWorkers();

    expect(mocks.scanOnce).toHaveBeenCalledTimes(1);
    expect(mocks.scanOnce.mock.calls[0]?.[0]).toBe("/synthetic/root");
  });

  it("scans before it refreshes", async () => {
    const order: string[] = [];
    mocks.scanOnce.mockImplementation(() => Promise.resolve(order.push("scan")));
    mocks.refreshPending.mockImplementation(() => Promise.resolve(order.push("refresh")));
    startWorkers();

    await until(() => order.length === 2);

    expect(order).toEqual(["scan", "refresh"]);
  });

  it("only refreshes when the collector is off", async () => {
    mocks.enabled = false;
    startWorkers();

    await until(() => mocks.refreshPending.mock.calls.length > 0);

    expect(mocks.scanOnce).not.toHaveBeenCalled();
  });

  it("waits for the scan in progress before closing the pool", async () => {
    let finish: () => void = () => undefined;
    mocks.scanOnce.mockImplementation(() => new Promise((resolve) => (finish = () => resolve({}))));
    startWorkers();
    await until(() => mocks.scanOnce.mock.calls.length > 0);

    const stopping = stopWorkers();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const closedEarly = mocks.closePool.mock.calls.length;
    finish();
    await stopping;

    expect(closedEarly).toBe(0);
    expect(mocks.scanOnce.mock.calls[0]?.[1].signal?.aborted).toBe(true);
    expect(mocks.closePool).toHaveBeenCalledTimes(1);
  });

  it("keeps running after a failed scan and logs only its class and code", async () => {
    const failure = Object.assign(new Error("secret /home/synthetic-user path"), { code: "ECONNREFUSED" });
    mocks.scanOnce.mockRejectedValueOnce(failure);
    startWorkers();

    await until(() => mocks.refreshPending.mock.calls.length > 0);

    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join("\n");
    expect(logged).toContain("collector.scan_failed");
    expect(logged).toContain("ECONNREFUSED");
    expect(logged).not.toContain("synthetic-user");
  });

  it("goes back to the normal interval after a good cycle following a failure", async () => {
    const delays: number[] = [];
    mocks.delay.mockImplementation((ms, value, options) => {
      delays.push(ms);
      return delays.length < 3 ? Promise.resolve() : (mocks.realDelay?.(ms, value, options) ?? Promise.resolve());
    });
    mocks.scanOnce
      .mockRejectedValueOnce(new Error("synthetic"))
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error("synthetic"));
    startWorkers();

    await until(() => delays.length === 3);

    expect(delays).toEqual([2 * POLL_INTERVAL_MS, POLL_INTERVAL_MS, 2 * POLL_INTERVAL_MS]);
  });

  it("backs off after failures, up to a minute", () => {
    expect(nextDelayMs(0)).toBe(POLL_INTERVAL_MS);
    expect(nextDelayMs(1)).toBe(2 * POLL_INTERVAL_MS);
    expect(nextDelayMs(10)).toBe(MAX_BACKOFF_MS);
  });

  it("applies migrations before the first scan", async () => {
    const order: string[] = [];
    mocks.migrate.mockImplementation(() => Promise.resolve(order.push("migrate")));
    mocks.scanOnce.mockImplementation(() => Promise.resolve(order.push("scan")));

    await migrateThenStartWorkers(false);
    await until(() => order.length === 2);

    expect(order).toEqual(["migrate", "scan"]);
  });

  it("exits with status 1 when migrations fail in production, logging only class and code", async () => {
    const exit = vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
    mocks.migrate.mockRejectedValue(
      Object.assign(new Error("password authentication failed for postgresql://synthetic-user@host/db"), { code: "28P01" }),
    );

    await migrateThenStartWorkers(true);

    const logged = errorSpy.mock.calls.map((call) => String(call[0])).join("\n");
    expect(exit).toHaveBeenCalledWith(1);
    expect(mocks.scanOnce).not.toHaveBeenCalled();
    expect(JSON.parse(logged)).toMatchObject({ event: "startup.migrate_failed", errorCode: "28P01", reason: "Error" });
    expect(logged).not.toContain("synthetic-user");
    expect(logged).not.toContain("postgresql://");
  });

  it("starts no worker when migrations fail outside production", async () => {
    mocks.migrate.mockRejectedValue(new Error("synthetic failure"));

    await migrateThenStartWorkers(false);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(mocks.scanOnce).not.toHaveBeenCalled();
    expect(mocks.refreshPending).not.toHaveBeenCalled();
  });

  it("does nothing when stopped without a start", async () => {
    await stopWorkers();

    expect(mocks.closePool).not.toHaveBeenCalled();
  });
});
