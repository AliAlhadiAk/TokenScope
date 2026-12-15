# Architecture

Behavior and schema are modelled on the `m-jovanovic/tokenscope` reference (read-only design reference). This file is the source of truth for **this** project. The schema below matches `db/migrations/0001`-`0003`.

## Data flow

```
Claude Code OTLP   → POST /v1/logs → bounded in-memory queue → batch writer ─┐
~/.claude/projects → folder collector (poll 5 s) + checkpoints ──────────────┼→ api_requests
Manual JSONL       → preview → import (first write wins) ────────────────────┘      │
                                                                       spend_1m → spend_1h → spend_1d
                                                                                    │
                                                                  dashboard (UI)  ◄─┴─►  /mcp (read-only)
```

## Sources

| Source | Input | Write behavior |
| --- | --- | --- |
| `live` | Claude Code OpenTelemetry request events at `/v1/logs` | Bounded queue, batch writer. Events in the queue are lost on crash |
| `claude-local` | JSONL session files under `~/.claude/projects` | Backfill on startup, poll for appended lines every 5 s. Merges growing snapshots, durable offsets |
| `history` | Manually uploaded completed session | Preview first. First imported version of a request wins |
| `demo` | Generated sample data | Labelled synthetic, own source |

The first three can overlap. **There is no cross-source deduplication and totals are never combined.**

### Live (OTLP)
Start Claude Code with a settings file that points its OTLP/HTTP JSON exporter at `http://localhost:5299/v1/logs`. Parse request events, keep allowlisted fields, enqueue. The queue is bounded; on overflow respond with a retryable status. A single batch writer drains it using binary `COPY`, up to 1,000 rows at least once a second, retrying with backoff after a database failure. Events in memory are lost on a crash. On `SIGTERM` the workers refuse new events and drain for up to 10 seconds, but Next 16 installs its own `SIGTERM` handler that exits with 143 first, so queued live events can be lost on shutdown until step 12 sets `NEXT_MANUAL_SIG_HANDLE` and exits explicitly after `stopWorkers`.

### Local collector
- Default folder: `%USERPROFILE%\.claude\projects` (Windows) or `~/.claude/projects` (Unix). Override with `TOKENSCOPE_CLAUDE_PROJECTS`.
- Code: `src/server/ingestion/parsers/transcript.ts` (one line → record or skip reason), `src/server/ingestion/to-usage-row.ts` (price and label), `src/server/ingestion/collector/` (discovery, reading, checkpoints, `scanOnce`), `src/server/workers.ts` (the loop).
- A single response can produce several usage snapshots. The event key is `hashId("request", requestId)`, or `hashId("message", message.id)` when there is no request id. The session is **not** part of it: a resumed or copied session repeats requests under another session id. The writer's `keep-largest` mode keeps the snapshot with the largest token total, replaced whole (D25). Before each write the collector gives every snapshot of a request in that batch the earliest `event_time` among the snapshots the writer accepts (a row it refuses, such as a year-0000 time, keeps its own time and is counted as `writeSkipped`), so the stored time is the earliest snapshot time of the batch that first stores the request, whichever snapshot wins. A later, larger snapshot replaces tokens and cost but never moves `event_time` (the writer does not update it).
- Repeated scans and copied files with the same identity never add a request.
- Discovery is recursive, `.jsonl` only, symbolic links (and Windows junctions) not followed. Files are opened read-only (`O_NOFOLLOW` where the platform has it).
- Checkpoints: `file_hash` is the hash of the path relative to the root with `/` separators. Reading streams from `byte_offset` to the size seen at the start of the scan and stops at the last newline, so an incomplete line waits. A line over 16 MiB (`MAX_LINE_BYTES`) is dropped as it streams and counted `too-long`. The file starts over at 0 when it is shorter than the offset, or when the hash of its first `head_length` bytes (at most 1,024) changed; a replacement that differs only after the first 1,024 bytes and is not shorter is not noticed. Rows are written in flushes of 2,000 and each checkpoint is saved after its rows commit, so a crash in between only re-reads lines. Only failures to open, stat or read a file are counted per file (`fileErrors`); a database error while writing rows or a checkpoint fails the whole scan, so `lastScanFailure` is set and the loop backs off.
- Skip reasons are a closed list: `invalid-json`, `not-usage` (user, summary, and other non-assistant lines, and assistant lines whose model is `<synthetic>`), `no-identity`, `bad-timestamp` (unparseable, or more than a day ahead), `bad-tokens`, `too-long`. Blank lines are ignored. Count skips; a session file's line count is not a request count.
- Workers: `register()` runs migrations, then `startWorkers()` runs scan → `refreshPending(now)` → wait 5 s, one cycle at a time; failures back off (doubling, up to 60 s) and are logged by class and code. With `LocalUsage__Enabled=false` the loop only refreshes. `SIGTERM` stops after the batch in progress and closes the pool; Next's own `SIGTERM` handler may exit first, which is safe because checkpoints follow commits.
- `GET /api/ingestion/status` returns the standard envelope: context for `claude-local` (earliest stored row to now, priced/unpriced counts), and `data` with `lastScanAt` (ISO UTC or null), `refreshPending` (boolean), `collectorEnabled`, the last scan's counts, last failures by code, and pending range count. No file names, paths, or hashes.
- Refresh historical aggregates after collection. The UI shows "pending refresh" while aggregates catch up.

### Manual import
Preview → import. Maximum 10 MiB and 50,000 records. Preview expires after 10 minutes. Intended for completed sessions; use the collector for growing files. Keeps the first imported version of each request across uploads.

Implemented (step 11): the upload streams line by line through `parseTranscriptLine` and only usage rows are kept, in an in-process store (5 previews, 10 minutes, ids from `crypto.randomUUID()`, shared across route bundles through `globalThis`). Snapshots of one request in the file are grouped first (largest kept, earliest time), then written with `first-wins` under `history`. A preview that expired answers 410, an unknown or replaced one 404. Commit removes the preview before writing and restores it if the write fails (503). At most 2 uploads are parsed at once (429 otherwise). Previews are lost on restart. The page `/import` is not linked from the dashboard header yet (that file belongs to step 08).

## Storage

Ordered, append-only files in `db/migrations/`, applied by `src/server/db/migrate.ts` under `pg_advisory_lock` and recorded in `schema_migrations (name, checksum, applied_at)`. The checksum is a SHA-256 of the file with normalized line endings; an applied file that changed is an error. A file starting with `-- no-transaction` is split on lines reading `-- statement` and each part is sent alone (continuous aggregates cannot be created in a transaction block); such files use `IF NOT EXISTS` so a half-applied file can run again.

- `0001_schema.sql`: extension, `request_keys`, the `api_requests` hypertable (daily chunks), `collector_checkpoints`, `pending_refreshes`.
- `0002_aggregates.sql`: `spend_1m`, `spend_1h`, `spend_1d` (over `spend_1h`) with refresh policies. All are real-time (`materialized_only = false`).
- `0003_reader_role.sql`: `tokenscope_reader` (`NOLOGIN`, `SELECT` only), granted to the migrating user so `SET LOCAL ROLE` works.

```sql
-- Replay protection lives outside the hypertable: a hypertable unique index must
-- include the time column, and an event's timestamp can change.
request_keys (
  source text, event_key text, event_time timestamptz, first_seen timestamptz,
  PRIMARY KEY (source, event_key)         -- event_time finds the stored row's chunk
)

api_requests (                            -- hypertable on event_time
  source, event_key, event_time, session_hash, model,
  input_tokens, output_tokens, cache_read_tokens, cache_write_tokens,
  cache_write_5m_tokens, cache_write_1h_tokens,   -- nullable: durations price differently
  cost_microdollars bigint,               -- NULL = unpriced. Never 0 for unknown
  cost_origin text,                       -- 'reported' | 'rate-card' | NULL
  price_version text                      -- rate card label when cost_origin = 'rate-card'
)                                         -- index (source, event_key, event_time DESC); no attribution column

collector_checkpoints (
  file_hash text PRIMARY KEY, byte_offset bigint, size_bytes bigint,
  head_hash text, head_length bigint,     -- detect a replaced file that is not shorter
  updated_at timestamptz
)

pending_refreshes (id, from_time, to_time) -- written with the rows so a crash leaves a to-do, not stale totals
```

**Pools.** `getPool()` is one bounded write pool (10 connections, 30 s statement timeout). `withReadOnly` runs `BEGIN READ ONLY`, `SET LOCAL ROLE tokenscope_reader`, `SET LOCAL statement_timeout = '5s'`, so a write fails even if the transaction mode were forgotten. `int8` and `numeric` results parse to `number` and throw above the safe-integer range.

**Test database.** `pnpm test:db` starts one `docker run --rm` TimescaleDB on a random loopback port with data on `tmpfs` (no volume), and gives each test file its own database.

Writes: `UsageEventWriter` claims keys in `request_keys` and writes accepted rows with binary `COPY` in **one transaction**. A failure leaves neither rows nor keys behind, so retries are safe.

Rollups (continuous aggregates): `spend_1m` and `spend_1h` over `api_requests`; `spend_1d` rolls up the hourly aggregate. Each carries `source`, `model`, bucket, token sums, `priced_cost_microdollars`, `priced_count`, and `unpriced_count`. Refresh policies maintain completed windows; import paths explicitly refresh historical ranges. Query code reads aggregates for complete buckets and raw rows for partial boundary buckets, so exact requested windows are preserved.

## Pricing

- Cost = reported value if present; otherwise rate card lookup; otherwise `NULL`.
- Rate card is code (`src/server/pricing/`), carries a date label (the label is stored in `price_version`), and is updated by hand. No network fetch.
- Assume standard API processing where the parser allows it. Unsupported modifiers, unknown models, and ambiguous cache-write duration → unpriced.
- Dollar totals cover priced rows only; show `priced_count / total_count` coverage next to every dollar figure.

## Query surfaces

**Dashboard:** request counts, tokens, estimated cost, model breakdown, optional attribution, source picker, coverage, ingestion status, database/chunk view.

**MCP at `/mcp` (HTTP, in-app):**

| Tool | Purpose |
| --- | --- |
| `get_spend_breakdown` | Totals per model for a source and range, costliest first (`limit`, default 50) |
| `get_daily_spend` | Totals per UTC day for a source and range |
| `find_spend_spikes` | Hour or day buckets above `threshold` (1.5 to 10, default 3) times the median priced-cost bucket; needs 5 such buckets |
| `run_report` | `unpriced_models`, `token_mix` or `busiest_hours` |

`source`, `from` and `to` are required; inputs are strict (unknown keys are errors). The endpoint is stateless (no sessions): POST only, GET and DELETE return 405, body capped at 256 KiB. Results are cut at 500 rows and say so (`truncated`). Tool failures are `isError` results with the stable codes (`invalid_request`, `unavailable` for a timeout, `internal`).

Every response includes source, exact time bounds, and priced/unpriced coverage. Reports use fixed SQL, a read-only transaction, a 5-second statement timeout, and a row cap. Parameters are validated; nothing is interpolated into SQL.

## Next.js specifics

- Route handlers touching the database: `runtime = 'nodejs'`, `dynamic = 'force-dynamic'`.
- Route handlers are not a place for long-running work. Collector and queue drain start from `instrumentation.ts` `register()` guarded by `NEXT_RUNTIME === 'nodejs'` and run exactly once per process **(proposed)**.
- Container uses `output: 'standalone'`. One process serves the UI, API, `/v1/logs`, `/mcp`, and the workers. Run a single replica: workers keep in-memory state.
- Migrations run at startup under a lock, or as an explicit `db:migrate` step before the app starts.

## Deployment

```
docker compose
  timescaledb   127.0.0.1:55432 → 5432   (volume preserved on stop)
  app           127.0.0.1:5299  → 8080   (Next.js standalone, non-root)
                bind mount ~/.claude/projects → /usage/claude (readonly)
```

Environment: `DATABASE_URL`, `TOKENSCOPE_PORT`, `TOKENSCOPE_DB_PORT`, `TOKENSCOPE_CLAUDE_PROJECTS`, `LocalUsage__Enabled`, `LocalUsage__ClaudePath`. Own-database deployments need the TimescaleDB extension and creation/ownership rights for migrations. Back up collector checkpoints with the usage rows.

## Operating limits

- Live queue is in memory; crash can lose unpersisted events.
- No retention policy.
- Estimates are not invoices or subscription charges.
- Session formats change; verify date and pricing coverage on your own data.
