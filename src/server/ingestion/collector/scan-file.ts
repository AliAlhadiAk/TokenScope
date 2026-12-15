import "server-only";
import { createHash } from "node:crypto";
import { constants, open } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";

import type { UsageRow } from "@/lib/contracts";
import { writeUsage } from "@/server/db/writer/usage";
import { parseTranscriptLine } from "@/server/ingestion/parsers/transcript";
import { toUsageRow } from "@/server/ingestion/to-usage-row";

import { saveCheckpoint } from "./checkpoints";
import type { Checkpoint, Pool } from "./checkpoints";
import type { DiscoveredFile } from "./discover";
import { readLines } from "./lines";
import type { LineEvent } from "./lines";
import { addCounts, emptyCounts } from "./counts";
import type { FileCounts } from "./counts";

/** At most this many leading bytes identify a file's content, to notice a replaced file that is not shorter. */
export const MAX_HEAD_BYTES = 1_024;
/** Rows per write; below the writer's batch size so one flush is one transaction. */
const FLUSH_ROWS = 2_000;

// O_NOFOLLOW does not exist on Windows; discovery already skips links there.
const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0);

export type ScanContext = { pool: Pool; now: Date; signal?: AbortSignal };

type Head = { hash: string; length: number };

async function readHead(handle: FileHandle, length: number): Promise<Head> {
  const buffer = Buffer.alloc(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await handle.read(buffer, filled, length - filled, filled);
    if (bytesRead === 0) break;
    filled += bytesRead;
  }
  return { hash: createHash("sha256").update(buffer.subarray(0, filled)).digest("hex"), length: filled };
}

/** Where to resume, or 0 when the file is new, shorter than the offset, or starts differently now. */
async function startOffset(handle: FileHandle, saved: Checkpoint | undefined, size: number): Promise<{ start: number; restarted: boolean }> {
  if (!saved) return { start: 0, restarted: false };
  if (size < saved.byteOffset) return { start: 0, restarted: true };
  const savedLength = saved.headLength ?? 0;
  if (savedLength > 0) {
    if (size < savedLength) return { start: 0, restarted: true };
    const head = await readHead(handle, savedLength);
    if (head.hash !== saved.headHash) return { start: 0, restarted: true };
  }
  return { start: saved.byteOffset, restarted: false };
}

class FileReader {
  readonly counts: FileCounts = emptyCounts();
  private rows: UsageRow[] = [];

  constructor(
    private readonly context: ScanContext,
    private readonly fileHash: string,
    private readonly checkpoint: Checkpoint,
  ) {}

  accept(event: LineEvent): void {
    this.counts.lines += 1;
    this.checkpoint.byteOffset = event.end;
    if (event.kind === "too-long") {
      this.counts.skipped["too-long"] += 1;
      return;
    }
    if (event.text.trim() === "") return;
    const parsed = parseTranscriptLine(event.text, this.context.now);
    if (parsed.kind === "skipped") this.counts.skipped[parsed.reason] += 1;
    else this.rows.push(toUsageRow(parsed.record, "claude-local"));
  }

  get full(): boolean {
    return this.rows.length >= FLUSH_ROWS;
  }

  /** Rows commit first; the checkpoint follows, so a crash in between only means reading the lines again. */
  async flush(): Promise<void> {
    const rows = this.rows;
    this.rows = [];
    if (rows.length > 0) addCounts(this.counts, await writeUsage(rows, "keep-largest", { pool: this.context.pool }));
    await saveCheckpoint(this.context.pool, this.fileHash, this.checkpoint);
  }
}

/**
 * Reads the complete lines a file gained since its checkpoint and stores their usage under `claude-local`.
 * The file is opened read-only and never changed. Stops between batches when the signal is aborted.
 * @throws File system errors (the caller counts them) and database errors (the caller retries the scan).
 */
export async function scanFile(context: ScanContext, file: DiscoveredFile, saved: Checkpoint | undefined): Promise<FileCounts> {
  const handle = await open(file.path, OPEN_FLAGS);
  try {
    const size = (await handle.stat()).size;
    const { start, restarted } = await startOffset(handle, saved, size);
    if (!restarted && saved && start >= size) return emptyCounts();

    const head = await readHead(handle, Math.min(size, MAX_HEAD_BYTES));
    const checkpoint: Checkpoint = { byteOffset: start, sizeBytes: size, headHash: head.hash, headLength: head.length };
    const reader = new FileReader(context, file.fileHash, checkpoint);
    reader.counts.restarted = restarted ? 1 : 0;
    for await (const event of readLines(handle, start, size)) {
      reader.accept(event);
      if (!reader.full) continue;
      await reader.flush();
      if (context.signal?.aborted) return reader.counts;
    }
    await reader.flush();
    return reader.counts;
  } finally {
    await handle.close();
  }
}
