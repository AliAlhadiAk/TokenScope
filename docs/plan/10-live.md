# 10 Live

Skills: `add-ingestion-parser`, `verify-ingestion`, `security-review`.

## Goal

Claude Code can send its telemetry to `/v1/logs`, and requests appear under `live` within seconds.

## Contracts

```ts
// src/server/ingestion/parsers/otlp.ts
export function parseOtlpLogs(body: unknown, now: Date): { records: UsageRecord[]; skipped: SkipCounts };

// src/server/ingestion/live/queue.ts
export const QUEUE_CAPACITY = 10_000;
export function enqueue(rows: UsageRow[]): boolean;   // all or nothing; false when they do not fit
export function drain(): Promise<void>;
```

Success is 200 with `{}`, as OTLP/HTTP requires, rather than the 202 in `.claude/rules/api-routes.md`; correct that table in this step. A full queue returns 503 with `Retry-After`.

## Tasks

1. Check the current Claude Code monitoring documentation for the event name, attributes, and settings **[verify]**, then write synthetic fixtures.
2. **Parser.** Read only the request event and its allowed attributes. Integers arrive as strings. Convert the reported cost from dollars to microdollars once, rounded, and treat a negative or non-finite value as missing.
3. **Identity.** `hashId("request", requestId)` when present. Otherwise `hashId("event", sessionId, sequence, timestamp)`, if the event has all three. Otherwise skip and count.
4. **Route.** JSON only, 4 MiB cap, compressed bodies refused with 415. Valid payloads without usage are a success, because retrying them would not help.
5. **Queue and drain.** The worker writes up to 1,000 rows at least once a second in `first-wins` mode. After a database failure the batch stays at the front and is retried with backoff, while new requests are refused once the queue is full.
6. On `SIGTERM`, refuse new events, then drain for at most 10 seconds.
7. Add queue depth, capacity, and refused batches to `/api/ingestion/status`.
8. Document setup in the README: the settings to add to Claude Code, that events still in memory are lost in a crash, and that `live` and `claude-local` show the same requests and must not be added.

## Tests

- A request event with and without a reported cost, 64-bit integers as strings, other events, and malformed nesting.
- Email, account id, and prompt attributes never reach a row or a log.
- The same export sent twice is counted once.
- A payload that does not fit is refused whole, and succeeds when retried after a drain.
- A database outage during a drain loses nothing and duplicates nothing.
- A missing Origin is accepted. A foreign Host, a foreign Origin, and an oversized body are refused.

## Done when

- `pnpm verify:ingestion` still passes.
- The user, or the builder with the user's approval, pointed a real Claude Code session at the server and saw its requests under `live`.

## Out of scope

OTLP metrics and traces, protobuf, and durable queues.
