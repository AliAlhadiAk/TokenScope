# Glossary

Use these words exactly. If code, docs, and UI use different words for the same thing, that is a bug.

| Term | Meaning |
| --- | --- |
| **Source** | Where a record came from: `live`, `claude-local`, `history`, or `demo`. Sources are never combined. |
| **`live`** | Request events received at `POST /v1/logs` from Claude Code's OTLP exporter. Lowest latency. Queue is in memory. |
| **`claude-local`** | Usage parsed from session JSONL under `~/.claude/projects` by the collector (backfill, then poll). |
| **`history`** | A completed session uploaded manually (preview, then import). First imported version of a request wins. |
| **`demo`** | Generated synthetic data, always labelled. |
| **Request** | One model API call (one row in `api_requests`). Not a conversation turn, not a session, not a line in a file. |
| **Session** | One Claude Code conversation. Many requests. A session file's line count is not a request count. |
| **Snapshot** | One of several partial/growing usage records written for the same request while it streams. Merged, never summed. |
| **Event key** | Hash of request (or fallback message) identity within a source. With `source`, it is the identity of a request. The session id is not part of it. |
| **Skip reason** | Why a line was not stored: `invalid-json`, `not-usage`, `no-identity`, `bad-timestamp`, `bad-tokens`, `too-long`. Counted, never stored. |
| **Replay protection** | `request_keys(source, event_key)`; claiming a key that already exists means the request is already stored. |
| **Claim** | Inserting a key into `request_keys`. Only claimed rows are written. |
| **Checkpoint** | Persisted byte offset and size for one session file (hashed identity), so the collector resumes after restart. |
| **Backfill** | First full read of existing session files. |
| **Allowlist** | The only fields persisted from a record. Everything else is dropped at the parser. |
| **Reported cost** | Cost the producer included in the record. Wins when present. |
| **Rate card** | Dated, hand-edited price table in code. Used when no reported cost exists. |
| **Priced / unpriced** | A row has a cost estimate (priced) or not (`NULL`, unpriced). Unpriced is never zero. |
| **Coverage** | `pricedCount / totalCount` for a window. Shown beside every dollar figure. |
| **Microdollar** | 1/1,000,000 USD. Storage unit for cost (`bigint`). |
| **Estimate** | All dollar amounts. Not invoices, not subscription charges. |
| **Hypertable** | TimescaleDB time-partitioned table (`api_requests`), chunked by `event_time`. |
| **Chunk** | One time partition of a hypertable (1 day here). |
| **Continuous aggregate** | Incrementally maintained rollup view: `spend_1m`, `spend_1h`, `spend_1d`. |
| **Edge bucket** | A partial bucket at a range boundary; read from raw rows so the requested window is exact. |
| **Pending refresh** | State where aggregates have not yet caught up with imported data. Shown in the UI. |
| **Binary COPY** | PostgreSQL bulk-load in binary format; used with key claims in one transaction. |
| **MCP** | Model Context Protocol; here, a read-only HTTP endpoint (`/mcp`) exposing fixed usage reports to Claude Code. |
| **Report** | A fixed, named SQL query behind an MCP tool or dashboard panel. Parameters validated; SQL never interpolated. |
| **Loopback** | `127.0.0.1` / `::1`; reachable only from the same machine. |
| **Gateway** | An authenticated reverse proxy in front of TokenScope. The only supported way to expose it beyond loopback. |
| **Bind guard** | Proposed startup check refusing a non-loopback bind without gateway configuration (Q10, unconfirmed). |
| **In-container bind** | The container-side listen address (`0.0.0.0`); safe only because compose publishes on `127.0.0.1`. |
| **Host/Origin allowlist** | Per-request check that defends against DNS rebinding and cross-site calls to the local API. |
| **Fixture** | Synthetic sample input in `fixtures/`. Real transcripts are never fixtures. |
