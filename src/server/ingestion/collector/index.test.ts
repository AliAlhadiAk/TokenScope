import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { UsageRow } from "@/lib/contracts";
import type * as FsModule from "node:fs/promises";

import type * as DiscoverModule from "@/server/ingestion/collector/discover";

import { assistantLine, jsonl } from "@/../fixtures/transcripts/lines";

const mocks = vi.hoisted(() => ({
  writeUsage: vi.fn<(rows: readonly UsageRow[]) => Promise<unknown>>(),
  saveCheckpoint: vi.fn<() => Promise<void>>(),
  discover: vi.fn<(root: string) => Promise<unknown>>(),
  failOn: null as "stat" | "head" | "lines" | null,
}));

vi.mock("@/server/db/writer/usage", () => ({ writeUsage: mocks.writeUsage }));
vi.mock("node:fs/promises", async (original) => {
  const actual = await original<typeof FsModule>();
  const ioError = (): Promise<never> => Promise.reject(Object.assign(new Error("EIO"), { code: "EIO", syscall: "read" }));
  const open = async (path: string, flags: number) => {
    const handle = await actual.open(path, flags);
    if (!path.endsWith("broken.jsonl") || mocks.failOn === null) return handle;
    let reads = 0;
    return {
      stat: () => (mocks.failOn === "stat" ? ioError() : handle.stat()),
      read: (buffer: Buffer, offset: number, length: number, position: number) => {
        reads += 1;
        const failing = (mocks.failOn === "head" && reads === 1) || (mocks.failOn === "lines" && reads === 2);
        return failing ? ioError() : handle.read(buffer, offset, length, position);
      },
      close: () => handle.close(),
    };
  };
  return { ...actual, default: { ...actual, open }, open };
});
vi.mock("@/server/db/pool", () => ({ getPool: () => ({}) }));
vi.mock("@/server/ingestion/collector/checkpoints", () => ({
  loadCheckpoints: () => Promise.resolve(new Map()),
  saveCheckpoint: mocks.saveCheckpoint,
}));
vi.mock("@/server/ingestion/collector/discover", async (original) => {
  const actual = await original<typeof DiscoverModule>();
  mocks.discover.mockImplementation(actual.discoverTranscripts);
  return { discoverTranscripts: mocks.discover };
});

import { scanOnce } from "@/server/ingestion/collector";
import { collectorState } from "@/server/ingestion/collector/status";

const socketError = (): Error =>
  Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET", syscall: "read", errno: -4077 });

describe("scanOnce error handling", () => {
  let root: string;

  beforeEach(async () => {
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    root = await mkdtemp(join(tmpdir(), "tokenscope-scan-unit-"));
    await writeFile(join(root, "session.jsonl"), jsonl([assistantLine({ requestId: "req_unit" })]));
    mocks.writeUsage.mockReset().mockResolvedValue({ inserted: 1, updated: 0, unchanged: 0, skipped: 0 });
    mocks.saveCheckpoint.mockReset().mockResolvedValue(undefined);
    mocks.failOn = null;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(root, { recursive: true, force: true });
  });

  it("fails the scan when writing rows hits a socket error, instead of counting a file error", async () => {
    mocks.writeUsage.mockRejectedValue(socketError());
    const before = collectorState().lastScanAt;

    await expect(scanOnce(root)).rejects.toMatchObject({ code: "ECONNRESET" });
    expect(collectorState().lastScanAt).toBe(before);
  });

  it("fails the scan when saving a checkpoint hits a socket error", async () => {
    mocks.saveCheckpoint.mockRejectedValue(socketError());

    await expect(scanOnce(root)).rejects.toMatchObject({ code: "ECONNRESET" });
  });

  it("counts a file that vanished after discovery and goes on with the rest", async () => {
    mocks.discover.mockResolvedValueOnce({
      files: [
        { path: join(root, "gone.jsonl"), fileHash: "synthetic-hash-gone" },
        { path: join(root, "session.jsonl"), fileHash: "synthetic-hash-present" },
      ],
      unreadableDirectories: 0,
    });

    const result = await scanOnce(root);

    expect(result).toMatchObject({ files: 2, fileErrors: 1, inserted: 1, complete: true });
  });

  it.each(["stat", "head", "lines"] as const)(
    "counts a %s read failure in the middle of a file as a file error and goes on",
    async (failOn) => {
      await writeFile(join(root, "broken.jsonl"), jsonl([assistantLine({ requestId: "req_broken" })]));
      mocks.failOn = failOn;

      const result = await scanOnce(root);

      expect(result).toMatchObject({ files: 2, fileErrors: 1, inserted: 1, complete: true });
    },
  );
});
