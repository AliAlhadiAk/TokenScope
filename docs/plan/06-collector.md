# 06 Collector

Skills: `add-ingestion-parser`, `verify-ingestion`, `security-review`.

## Goal

With the collector on, existing Claude Code history appears under `claude-local`, and new requests follow within seconds.

## Contracts

```ts
// src/server/ingestion/parsers/transcript.ts (11 reuses it)
export type ParsedLine = { kind: "usage"; record: UsageRecord } | { kind: "skipped"; reason: SkipReason };
export function parseTranscriptLine(line: string, now: Date): ParsedLine;

// src/server/ingestion/to-usage-row.ts (10 and 11 reuse it)
export function toUsageRow(record: UsageRecord, source: Source): UsageRow;

// src/server/ingestion/collector/index.ts
export function scanOnce(root: string): Promise<ScanResult>;   // counts only, never paths

// src/server/workers.ts
export function startWorkers(): void;      // safe to call twice
export function stopWorkers(): Promise<void>;
```

`SkipReason` is a closed list: `invalid-json`, `not-usage`, `no-identity`, `bad-timestamp`, `bad-tokens`, `too-long`.

## Tasks

1. **Fixtures first.** Write synthetic transcripts from current documentation, never from real files. The field names in `docs/TECH-REFERENCE.md` 1a are **[verify]**; ask the user to confirm the shape if the documentation does not settle it.
2. **Parser.** A Zod schema picks the allowed fields into a new object. The event key is `hashId("request", requestId)`, or `hashId("message", messageId)` when there is no request id. The session is not part of it, because a resumed or copied session repeats requests under another session id. Records dated more than a day ahead are skipped.
3. **File discovery.** Recursive, `.jsonl` only, symbolic links not followed, files opened read-only. The file key is the hash of the path relative to the root.
4. **Reading.** Stream from the saved offset and stop at the last newline, so an incomplete line waits. A line over `MAX_LINE_BYTES` (16 MiB) is skipped without being held in memory.
5. **Replaced files.** Start over when the file is shorter than the offset, or when the hash of its first `head_length` bytes (at most 1,024) no longer matches.
6. **Checkpoints** are saved after the rows commit. A crash in between means reading the lines again, which the writer already tolerates.
7. **Workers.** A scan, then a refresh, then a 5-second wait, so scans never overlap. A failed scan is logged by class and retried with backoff. `SIGTERM` finishes the current batch and closes the pool. `register()` runs migrations before it starts the workers.
8. **`GET /api/ingestion/status`**: last scan time, file count, skip counts, pending refresh. No file names or hashes.
9. **`scripts/verify-ingestion.ts`** runs the ten scenarios in `.claude/rules/testing.md` on its own test database, prints one line each, and exits nonzero on any failure.

## Tests

- Each supported shape, each skip reason, and each fallback key.
- A record with prompt text, a path, and a project name in every unused field: none of them appears in the row, the logs, or the status response.
- An append, a line completed on the second scan, a truncated file, a same-size replacement, and a copied file.
- A restart between the row commit and the checkpoint adds nothing.
- File contents and modification times are unchanged after a scan.
- `startWorkers` twice starts one loop.

## Done when

- `pnpm verify:ingestion` passes all ten scenarios.
- A production build with a fixture folder fills `claude-local`, and a line appended by hand is counted within ten seconds.

## Out of scope

Live telemetry (10), manual import (11), and any reading of the real `~/.claude/projects` by an agent.
