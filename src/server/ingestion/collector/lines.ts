import "server-only";
import type { FileHandle } from "node:fs/promises";

import { MAX_LINE_BYTES } from "@/server/ingestion/parsers/transcript";

const READ_CHUNK_BYTES = 64 * 1024;
const NEWLINE = 0x0a;
const CARRIAGE_RETURN = 0x0d;

/** `end` is the byte offset just after the line's newline: where the next read may start. */
export type LineEvent = { kind: "line"; text: string; end: number } | { kind: "too-long"; end: number };

/**
 * Splits bytes into complete lines. A line longer than the limit is dropped as soon as it passes
 * the limit, so its bytes are never held; it is reported once its newline arrives.
 */
export class LineSplitter {
  private parts: Buffer[] = [];
  private bytes = 0;
  private overflow = false;

  constructor(private readonly maxLineBytes: number = MAX_LINE_BYTES) {}

  /** @param chunkStart Byte offset of `chunk` in the file. */
  push(chunk: Buffer, chunkStart: number): LineEvent[] {
    const events: LineEvent[] = [];
    let cursor = 0;
    while (cursor < chunk.length) {
      const newline = chunk.indexOf(NEWLINE, cursor);
      if (newline === -1) {
        this.append(chunk.subarray(cursor));
        break;
      }
      this.append(chunk.subarray(cursor, newline));
      events.push(this.finish(chunkStart + newline + 1));
      cursor = newline + 1;
    }
    return events;
  }

  private append(part: Buffer): void {
    if (this.overflow || part.length === 0) return;
    if (this.bytes + part.length > this.maxLineBytes) {
      this.overflow = true;
      this.parts = [];
      this.bytes = 0;
      return;
    }
    // The read buffer is reused for the next chunk, so the slice must be copied.
    this.parts.push(Buffer.from(part));
    this.bytes += part.length;
  }

  private finish(end: number): LineEvent {
    const overflow = this.overflow;
    let line = Buffer.concat(this.parts, this.bytes);
    this.parts = [];
    this.bytes = 0;
    this.overflow = false;
    if (overflow) return { kind: "too-long", end };
    if (line.at(-1) === CARRIAGE_RETURN) line = line.subarray(0, -1);
    return { kind: "line", text: line.toString("utf8"), end };
  }
}

/**
 * Streams the complete lines between `start` and `end`. Bytes after the last newline are not
 * reported: an incomplete line waits for the next scan.
 */
export async function* readLines(
  handle: FileHandle,
  start: number,
  end: number,
  maxLineBytes: number = MAX_LINE_BYTES,
): AsyncGenerator<LineEvent> {
  const splitter = new LineSplitter(maxLineBytes);
  const buffer = Buffer.allocUnsafe(READ_CHUNK_BYTES);
  let position = start;
  while (position < end) {
    const { bytesRead } = await handle.read(buffer, 0, Math.min(READ_CHUNK_BYTES, end - position), position);
    if (bytesRead === 0) return;
    yield* splitter.push(buffer.subarray(0, bytesRead), position);
    position += bytesRead;
  }
}
