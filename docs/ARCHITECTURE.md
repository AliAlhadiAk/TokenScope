# Architecture

Behavior and schema are modelled on the `m-jovanovic/tokenscope` reference (read-only design reference). This file is the source of truth for **this** project. The SQL and layout below are a sketch until migrations exist.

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
Start Claude Code with a settings file that points its OTLP/HTTP JSON exporter at `http://localhost:5299/v1/logs`. Parse request events, keep allowlisted fields, enqueue. The queue is bounded; on overflow respond with a retryable status. A single batch writer drains it using binary `COPY`.

### Local collector
- Default folder: `%USERPROFILE%\.claude\projects` (Windows) or `~/.claude/projects` (Unix). Override with `TOKENSCOPE_CLAUDE_PROJECTS`.
- A single response can produce several usage snapshots. Group supported records by session/request identity and merge growing token totals. Fall back to message identity when request identity is absent.
- Repeated scans and copied files with the same identity never add a request.
- Persist per-file offsets (hashed file identity). An incomplete trailing line waits for completion. A truncated or replaced file is rescanned under replay protection.
- Skip non-usage messages, unsupported shapes, and records without usable identity. Count skips; a session file's line count is not a request count.
- Refresh historical aggregates after collection. The UI shows "pending refresh" while aggregates catch up.

### Manual import
Preview → import. Maximum 10 MiB and 50,000 records. Preview expires after 10 minutes. Intended for completed sessions; use the collector for growing files. Keeps the first imported version of each request across uploads.

## Storage (sketch)

```sql
-- Replay protection lives outside the hypertable: a hypertable unique index must
-- include the time column, and an event's timestamp can change.
CREATE TABLE request_keys (
  source      text        NOT NULL,
  event_key   text        NOT NULL,      -- hashed identity
  first_seen  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, event_key)
);

CREATE TABLE api_requests (
  source              text        NOT NULL,
  event_key           text        NOT NULL,
  event_time          timestamptz NOT NULL,
  session_hash        text,
  model               text,
  input_tokens        bigint,
  output_tokens       bigint,
  cache_read_tokens   bigint,
  cache_write_tokens  bigint,
  cost_microdollars   bigint,            -- NULL = unpriced. Never 0 for unknown
  cost_origin         text,              -- 'reported' | 'rate-card' | NULL
  price_version       text,              -- rate card label when cost_origin = 'rate-card'
  attribution         jsonb              -- optional, may be private
);
SELECT create_hypertable('api_requests', 'event_time', chunk_time_interval => INTERVAL '1 day');
CREATE INDEX ON api_requests (source, event_key, event_time DESC);

CREATE TABLE collector_checkpoints (
  file_hash   text PRIMARY KEY,
  byte_offset bigint NOT NULL,
  size_bytes  bigint NOT NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);
```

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
| `get_spend_breakdown` | Spend by model/dimension for a source and range |
| `get_daily_spend` | Daily series for a source and range |
| `find_spend_spikes` | Days or hours that exceed a baseline |
| `run_report` | Named fixed reports with validated parameters |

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

Environment: `ConnectionStrings__tokenscope`-style connection string **(naming proposed)**, `TOKENSCOPE_PORT`, `TOKENSCOPE_DB_PORT`, `TOKENSCOPE_CLAUDE_PROJECTS`, `LocalUsage__Enabled`, `LocalUsage__ClaudePath`. Own-database deployments need the TimescaleDB extension and creation/ownership rights for migrations. Back up collector checkpoints with the usage rows.

## Operating limits

- Live queue is in memory; crash can lose unpersisted events.
- No retention policy.
- Estimates are not invoices or subscription charges.
- Session formats change; verify date and pricing coverage on your own data.
