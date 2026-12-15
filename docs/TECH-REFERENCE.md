# Technical reference

One place for how each product and protocol behaves **as it matters to TokenScope**. It is a memory aid, not vendor documentation. Where a fact came from memory of upstream docs and has not been exercised against this project, it is tagged **[verify]**: check the upstream docs for the pinned version before coding against it, then remove the tag and record the version here.

Versions pinned for this project (fill in at scaffold time; never `latest`):

| Component | Version | Notes |
| --- | --- | --- |
| Node.js | 24 (LTS line; developed on 24.20) | Also the runtime for `.claude/hooks/*.mjs` and CI |
| pnpm | 11.24.0 | CI pins it in `.github/workflows/ci.yml` |
| Next.js | 16.5.1 | App Router, `output: 'standalone'` |
| React | 19.3.1 | |
| TimescaleDB image | `timescale/timescaledb:2.32.3-pg17` | Pinned in `docker-compose.yml` and `tests/harness/database.ts`; keep them equal |
| PostgreSQL driver | `pg` 8.23.1 + `pg-copy-streams` 7.0.0 | DECISIONS D13 |
| MCP SDK | `@modelcontextprotocol/sdk` 1.32.2 | |
| Zod | 4.6.7 | Input validation |
| Tailwind CSS | 4.3.5 | CSS-first config in `src/app/globals.css`, PostCSS plugin `@tailwindcss/postcss` |
| shadcn/ui | components copied into `src/components/ui` (Radix primitives) | System fonts only; nothing loads from another host |
| Recharts | 3.11.3 | Used through `src/components/ui/chart.tsx` |
| Vitest | 5.1.2 | Two projects: `node` (`*.test.ts`) and `jsdom` (`*.test.tsx`); `server-only` aliased to its empty module |
| tsx | 4.23.16 | Scripts importing `src/server` run with `--conditions=react-server` so `server-only` resolves to its empty module |

### Known peer-dependency warnings

`pnpm peers check` reports an unmet `eslint` peer: `eslint-plugin-import`, `eslint-plugin-jsx-a11y` and `eslint-plugin-react` (pulled in by `eslint-config-next` 16.5.1) declare ESLint up to 9, and the project uses ESLint 10. Lint runs clean with zero warnings, so this is accepted until `eslint-config-next` widens its ranges.

pnpm 11 blocks dependency build scripts by default. `pnpm-workspace.yaml` sets `allowBuilds: esbuild: false`: esbuild ships its binary as a platform optional dependency, so its postinstall is not needed (verified: `pnpm tsx --version` and `pnpm install --frozen-lockfile` both succeed).

## 1. Claude Code as a data producer

### 1a. Session transcripts (source `claude-local`, `history`)

- Location: `~/.claude/projects/<encoded-project-dir>/<session-id>.jsonl` (`%USERPROFILE%\.claude\projects` on Windows). One JSON object per line, appended while the session runs. **[verify]** layout can change between Claude Code versions.
- **The directory name encodes the project path. That is private.** TokenScope never stores it, never logs it, never returns it. Only a hash of file identity is kept (for checkpoints).
- Usage lives on assistant message records, under a `message.usage` object with input, output, cache-creation and cache-read token counts, alongside `message.model`, a message id, a request id, a session id, and a timestamp. **[verify]** exact field names against a synthetic fixture you build from current docs, not from your own transcripts.
- What the step 06 parser reads, and nothing else. `message.usage` follows the Messages API usage object: `input_tokens`, `output_tokens`, `cache_read_input_tokens`, `cache_creation_input_tokens`, `cache_creation.ephemeral_5m_input_tokens` / `ephemeral_1h_input_tokens`, `service_tier` (`standard`, `priority`, `batch`), `server_tool_use.web_search_requests`, plus `speed` (`fast`). The line envelope is `type` (`"assistant"`), `requestId`, `sessionId`, `timestamp` (ISO-8601), `message.id`, `message.model`, and an optional `costUSD` on older versions. The usage object is documented API behavior. The envelope names (`type`, `requestId`, `sessionId`, `timestamp`, `message.id`, `costUSD`, the `<synthetic>` model on client-made error lines) are **[verify]**: they are not in official documentation, and the fixtures in `fixtures/transcripts/` were written to this shape, not copied from transcripts. If a field moves, records show up as `not-usage` or `no-identity` skips in `/api/ingestion/status`.
- **One API response can appear on several lines** (streaming writes growing snapshots of the same message). Token counts grow across them. Identity (request id, falling back to message id) groups them; the collector merges to the latest/maximal totals and never adds snapshots together. This is the single most likely source of double-counting.
- Lines may be incomplete at the tail (writer mid-append), or be non-usage records (user messages, tool results, summaries). Both are normal: wait or skip, count, continue.
- Transcript files can contain prompts, responses, tool inputs, and file contents. Treat every line as sensitive input; the parser extracts allowlisted fields into a **new** object and drops the rest (invariant 4).

### 1b. OpenTelemetry export (source `live`)

- Claude Code can export telemetry over OTLP when enabled through environment variables or a settings file **[verify names]**: `CLAUDE_CODE_ENABLE_TELEMETRY=1`, `OTEL_LOGS_EXPORTER=otlp`, `OTEL_EXPORTER_OTLP_PROTOCOL=http/json`, `OTEL_EXPORTER_OTLP_ENDPOINT=http://localhost:5299`. Logs are POSTed to `<endpoint>/v1/logs`.
- Request events (`claude_code.api_request`, checked against the Claude Code monitoring docs) carry the attributes `event.name` (`api_request`), `event.timestamp`, `event.sequence`, `session.id`, `request_id`, `model`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_creation_tokens`, `cache_creation_5m_tokens` / `cache_creation_1h_tokens` (both `0` when the API gave no split, so a split that does not add up to the total is treated as unknown), `cost_usd`, `cost_usd_micros`, `duration_ms`, and `speed` (`fast` or `normal`). The parser reads only these. For an `http://` endpoint the exporter defaults to `http/protobuf`, so `OTEL_EXPORTER_OTLP_PROTOCOL=http/json` is required. Reported cost wins over the rate card (invariant 2).
- The OTLP/JSON envelope nests `resourceLogs[] → scopeLogs[] → logRecords[]`; attributes are arrays of `{ key, value: { stringValue | intValue | doubleValue ... } }`. Note OTLP JSON encodes 64-bit ints as **strings**; parse them with `BigInt` / checked conversion.
- Events can also carry identifying attributes (user email, account or organization ids, session id). **Drop everything not on the allowlist.** Session/request ids are stored only as hashes. Never enable prompt logging on the Claude Code side for this project.
- Delivery: the exporter batches and retries; a `429`/`503` with `Retry-After` is the correct backpressure signal.

### 1c. What an "estimate" means

Reported cost is the client's number. Rate-card cost is our calculation from a hand-maintained price table. Neither is an invoice. Subscription plans (flat-rate) do not map to per-token cost at all. See `.claude/rules/pricing.md`.

## 2. PostgreSQL and TimescaleDB

- **Hypertable:** `SELECT create_hypertable('api_requests', 'event_time', chunk_time_interval => INTERVAL '1 day')`. Rows are partitioned into time chunks; queries with a time predicate touch only relevant chunks.
- **Unique indexes on a hypertable must include the partitioning column.** That is why identity lives in `request_keys(source, event_key)` outside the hypertable, and why an event whose timestamp changes cannot be deduplicated by a hypertable constraint.
- **Continuous aggregates** (`CREATE MATERIALIZED VIEW ... WITH (timescaledb.continuous)`) precompute `time_bucket` rollups. Facts that bite:
  - Creating one **cannot run inside a transaction block**. The migration runner must execute those statements outside its normal per-migration transaction (`WITH NO DATA`, then policy, then explicit refresh).
  - They are materialized-only by default in recent versions **[verify]**: data newer than the last refresh is not in the view. That is why queries read aggregates for complete buckets and raw rows for the partial edge buckets.
  - Verified on 2.32.3: after a refresh, rows newer than its watermark show up in `spend_1m` and `spend_1h` without another refresh, but not in `spend_1d` until it is refreshed. Real-time reads add only data after the watermark, so late or backfilled rows older than the watermark stay invisible until their range is refreshed explicitly (a test showed 7 requests where the raw rows had 67). The writer therefore records every changed range in `pending_refreshes`, and `refreshPending` refreshes it. Ranges that reach into the current UTC day stay pending (merged to one row per day) and are refreshed again until the day closes, because refreshing an open bucket moves the watermark past rows that arrive later. Queries never read `spend_1d`.
  - Hierarchical aggregates are supported: `spend_1d` is defined over `spend_1h`, not over raw rows **[verify]** minimum version.
  - Refresh: `add_continuous_aggregate_policy(...)` for recent windows; `CALL refresh_continuous_aggregate(view, start, end)` after bulk historical imports. The `CALL` also cannot run in a transaction block, and MCP must never be able to issue it.
  - Changing an aggregate's definition means dropping and recreating it (a destructive migration; see `add-migration`).
- Not used in v1: compression policy, retention policy (open item), tiered storage.
- Time zones: columns are `timestamptz`; the server timezone is UTC; bucket in UTC unless a report explicitly takes a zone.
- Read-only access: `BEGIN READ ONLY; SET LOCAL statement_timeout = '5s'; ...; COMMIT`. A dedicated DB role with `SELECT` only on reporting views (DECISIONS P4) means a bug cannot write even if the transaction mode is forgotten.
- Own-database deployments need the TimescaleDB extension installed and rights to `CREATE EXTENSION` and create hypertables/aggregates.

## 3. Binary `COPY`

- `COPY api_requests (...) FROM STDIN WITH (FORMAT binary)` streams rows in PostgreSQL's binary wire format: far less parsing than `INSERT` or text `COPY`. It is the bulk-write path for batches.
- Format: file header (`PGCOPY\n\377\r\n\0`, flags, header extension length), then per row an `int16` field count and per field an `int32` byte length (`-1` = NULL) followed by the bytes, then a `-1` `int16` trailer. Types are encoded in their **binary** form: `int8` = 8 bytes big-endian, `timestamptz` = `int8` microseconds since 2000-01-01 UTC, `text` = UTF-8 bytes, `jsonb` = a version byte `1` then JSON text. **[verify]**
- `pg-copy-streams` provides the stream plumbing, not row encoding. Either write a small, well-tested encoder (preferred: only ~6 column types) or choose a driver that encodes for you. The encoder lives in `src/server/db/copy/` with golden-byte tests.
- `COPY` has no `ON CONFLICT`. Therefore **claim keys first**, in the same transaction:
  1. `INSERT INTO request_keys (source, event_key) ... ON CONFLICT DO NOTHING RETURNING event_key`
  2. `COPY` only the rows whose keys were returned
  3. Commit. Any failure rolls back both, so a retry is safe.
- Hypertable inserts work with `COPY`. Large batches (thousands of rows) beat many small ones; cap batch size so memory stays bounded.

## 4. MCP (Model Context Protocol)

- Purpose here: let Claude Code ask TokenScope usage questions in natural language ("what did I spend on Opus yesterday?") through a small set of **read-only** tools, instead of the user opening the dashboard.
- Transport: **Streamable HTTP** served by this app at `/mcp`. Client sends JSON-RPC 2.0 messages by `POST`; the server answers JSON (or an SSE stream when it needs to stream). Core methods: `initialize`, `tools/list`, `tools/call`. Stateless operation (no session id) is acceptable because the tools are pure reads. **[verify]** spec revision and SDK API; the SDK's Node transport takes Node `req/res`, so in a Next route handler you need the web-standard transport variant or a thin adapter.
- Spec guidance that matters for us: servers must validate the `Origin` header to prevent DNS-rebinding, and should bind loopback when local. This is the same host/origin allowlist as every other route (invariant 6).
- Tool definition = name, description, JSON-schema input (from Zod), handler. Handlers call a **fixed SQL report function**; the model supplies only validated parameters (source, range, bucket, model filter, limit).
- Register with Claude Code: `claude mcp add --transport http tokenscope http://127.0.0.1:5299/mcp` **[verify flags]**. Because there is no auth, this works only while the server is loopback or behind a gateway that injects auth.
- Tool outputs are text/JSON the model reads. Include the context block (source, bounds, coverage, estimate). Never return raw rows beyond the row cap and never free-form text from stored data.

## 5. Next.js (App Router) facts that affect this design

- `instrumentation.ts` exports `register()`, called once when the server starts; check `process.env.NEXT_RUNTIME === 'nodejs'` before importing Node-only code. Used to start workers. Keep Node APIs such as `process.exit` out of the file itself (Turbopack warns that they are unsupported on Edge); call a server module instead.
- Verified on 16.5.1 (`next/dist/server/lib/start-server.js`): `next start` and the standalone `server.js` install their own `SIGINT`/`SIGTERM` handlers, close the HTTP server, then `process.exit(143)`, unless `NEXT_MANUAL_SIG_HANDLE` is set. The workers' own `SIGTERM` listener therefore may not get to finish its batch. Data stays correct because checkpoints are saved after rows commit.
- Next can load `instrumentation.ts` and route handlers as separate module instances in one process. State shared between them (worker loop, collector status) lives on `globalThis` under a `Symbol.for` key.
- `output: 'standalone'` writes a minimal `server.js` plus traced `node_modules`. It reads `PORT` and `HOSTNAME`. In Docker, the image's default `HOSTNAME` is the container id, so set it explicitly or the server may not listen where the port mapping expects.
- Route handlers run on Node when `runtime = 'nodejs'`. `dynamic = 'force-dynamic'` prevents static optimisation and caching of data routes. Fetch caching defaults differ by major version: read the docs for the pinned version.
- `NEXT_PUBLIC_*` is inlined at build time. Server env is read at runtime. Env validation therefore runs in the server process at startup.
- Server Components cannot import client-only code and vice versa; `server-only` makes accidental imports a build error.

## 6. Docker and networking

- Published port syntax `HOST_IP:HOST_PORT:CONTAINER_PORT`. Without `HOST_IP` Docker publishes on all interfaces (and, on Linux, can bypass host firewall rules via its own iptables chains). With `127.0.0.1:` only the local machine can connect.
- Inside the container the app binds all interfaces (see `.claude/rules/infrastructure.md`); the **publish prefix** is the loopback boundary.
- Bind mounts: `~/.claude/projects` is mounted **read-only**. On Windows with Docker Desktop, bind-mounted paths and file-change notification behave differently (no inotify through the VM); that is one reason the collector polls every 5 s instead of watching.
- DNS rebinding: a malicious web page can resolve its own hostname to `127.0.0.1` and call the local API from the user's browser. The `Host` header then carries the attacker's hostname. The allowlist (`localhost`, `127.0.0.1`, `[::1]` with the configured port) rejects it.

## 7. Where to look first when something is wrong

| Symptom | Likely cause | Check |
| --- | --- | --- |
| Totals too high | Growing snapshots summed, or two sources combined | `ingestion.md`; aggregate equality check |
| Dollar total is lower than expected | Unpriced rows excluded from dollars (by design) | Coverage count; unpriced-model list |
| Recent data missing from charts | Aggregate not refreshed (materialized-only) | Edge-bucket raw read; refresh state |
| Same request twice across sources | By design (no cross-source dedupe) | Source picker |
| Collector re-imports a file | Offset lost or file replaced | `collector_checkpoints`; replay protection should still prevent duplicates |
| App unreachable from host in Docker | Container bound to loopback or wrong port | In-container bind; compose publish |
| `COPY` fails with encoding error | Binary field encoding mismatch | Golden-byte encoder tests |
| A container named `tokenscope-test-*` is still running after a test run | The `pnpm test:db` run was killed before its teardown | `docker ps --filter name=tokenscope-test-`, then `docker stop <name>`. It was started with `--rm` on tmpfs, so stopping removes it and leaves no volume |
