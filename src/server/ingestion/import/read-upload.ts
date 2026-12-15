import "server-only";

import type { UsageRow } from "@/lib/contracts";
import { ApiError } from "@/server/api/errors";
import { collapseRows, isWritable } from "@/server/db/writer/rows";
import { LineSplitter } from "@/server/ingestion/collector/lines";
import type { LineEvent } from "@/server/ingestion/collector/lines";
import { withEarliestTimes } from "@/server/ingestion/collector/scan-file";
import { SKIP_REASONS, parseTranscriptLine } from "@/server/ingestion/parsers/transcript";
import { toUsageRow } from "@/server/ingestion/to-usage-row";

import { IMPORT_CONTENT_TYPE, MAX_IMPORT_BYTES, MAX_IMPORT_RECORDS } from "./limits";
import type { ModelCount, PreviewSummary } from "./store";

const MAX_MODELS_LISTED = 50;
/** Each parse can hold up to 10 MiB of rows; more at once is refused so memory stays bounded. */
export const MAX_CONCURRENT_PARSES = 2;
let activeParses = 0;
const NEWLINE = Buffer.from("\n");

const TOO_BIG = "This file is over 10 MB. The collector can read larger sessions.";
const TOO_MANY = "This file has more than 50,000 records. The collector can read larger sessions.";
const NOTHING = "No usage records were found. Choose a finished Claude Code session file (.jsonl).";

export type ParsedUpload = { rows: UsageRow[]; summary: PreviewSummary };

function mediaType(request: Request): string {
  return (request.headers.get("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function emptySkips(): PreviewSummary["skipped"] {
  const skipped = { unwritable: 0 } as PreviewSummary["skipped"];
  for (const reason of SKIP_REASONS) skipped[reason] = 0;
  return skipped;
}

class Upload {
  records = 0;
  readonly skipped = emptySkips();
  readonly rows: UsageRow[] = [];

  constructor(private readonly now: Date) {}

  accept(event: LineEvent): void {
    if (event.kind === "line" && event.text.trim() === "") return;
    this.records += 1;
    if (this.records > MAX_IMPORT_RECORDS) throw new ApiError("payload_too_large", TOO_MANY);
    if (event.kind === "too-long") {
      this.skipped["too-long"] += 1;
      return;
    }
    const parsed = parseTranscriptLine(event.text, this.now);
    if (parsed.kind === "skipped") this.skipped[parsed.reason] += 1;
    else this.rows.push(toUsageRow(parsed.record, "history"));
  }
}

async function streamLines(body: ReadableStream<Uint8Array>, upload: Upload): Promise<void> {
  const splitter = new LineSplitter();
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const start = total;
      total += value.byteLength;
      if (total > MAX_IMPORT_BYTES) throw new ApiError("payload_too_large", TOO_BIG);
      for (const event of splitter.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength), start)) upload.accept(event);
    }
    // The last line of a finished file may have no newline.
    for (const event of splitter.push(NEWLINE, total)) upload.accept(event);
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }
}

function summarize(upload: Upload, grouped: UsageRow[], collapsed: UsageRow[]): PreviewSummary {
  const models = new Map<string | null, number>();
  let priced = 0;
  let from = Infinity;
  let to = -Infinity;
  for (const row of collapsed) {
    models.set(row.model, (models.get(row.model) ?? 0) + 1);
    if (row.cost.microdollars !== null) priced += 1;
    from = Math.min(from, row.eventTime.getTime());
    to = Math.max(to, row.eventTime.getTime());
  }
  const listed: ModelCount[] = [...models].map(([model, requests]) => ({ model, requests }));
  listed.sort((a, b) => b.requests - a.requests);
  return {
    records: upload.records,
    requests: collapsed.length,
    from: new Date(from).toISOString(),
    to: new Date(to + 1).toISOString(),
    models: listed.slice(0, MAX_MODELS_LISTED),
    pricedCount: priced,
    unpricedCount: collapsed.length - priced,
    groupedSnapshots: grouped.length - collapsed.length,
    skipped: upload.skipped,
  };
}

/**
 * Streams an uploaded session file line by line and keeps usage rows only (source `history`).
 * Snapshots of one request are grouped, keeping the largest, with the earliest time among them.
 * @throws ApiError `unsupported_media_type`, `payload_too_large` (bytes or records), `unprocessable` (no usage).
 */
export async function readUpload(request: Request, now: Date): Promise<ParsedUpload> {
  if (mediaType(request) !== IMPORT_CONTENT_TYPE) {
    throw new ApiError("unsupported_media_type", `Send the file as ${IMPORT_CONTENT_TYPE}.`);
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > MAX_IMPORT_BYTES) throw new ApiError("payload_too_large", TOO_BIG);

  if (activeParses >= MAX_CONCURRENT_PARSES) {
    throw new ApiError("rate_limited", "Another file is being read. Wait a moment and try again.");
  }
  const upload = new Upload(now);
  activeParses += 1;
  try {
    if (request.body) await streamLines(request.body, upload);
  } finally {
    activeParses -= 1;
  }

  const writable = upload.rows.filter(isWritable);
  upload.skipped.unwritable = upload.rows.length - writable.length;
  const collapsed = collapseRows(withEarliestTimes(writable), "keep-largest");
  if (collapsed.length === 0) throw new ApiError("unprocessable", NOTHING);
  return { rows: collapsed, summary: summarize(upload, writable, collapsed) };
}
