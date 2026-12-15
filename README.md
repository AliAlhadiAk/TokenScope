# TokenScope

**See what your Claude Code usage costs, locally, honestly, and queryable from inside Claude Code.**

TokenScope records Claude Code API requests, token counts, and **estimated** costs into TimescaleDB. It imports your existing local history, follows new requests as they happen, shows them in a dashboard, and exposes read-only [MCP](https://modelcontextprotocol.io) tools so you can ask "what did I spend on Opus yesterday?" without leaving the terminal.

> **Status: scaffolded, features not started.** This repository contains a Next.js scaffold, the architecture, security model, decision log, [build plan](docs/plan/README.md), and the engineering guardrails (rules, skills, hooks, lint) the build follows. See [Roadmap](#roadmap). Nothing in this README describes behavior that has not been designed; features are written as plans, not claims.

## Why this project is interesting

It is a small system with real engineering constraints, each of which shaped the design:

| Problem | Design response |
| --- | --- |
| The same request can be reported by several sources (live telemetry, local transcripts, manual upload) | Sources are **never merged or deduplicated across each other**. Every number is scoped to one source, and the UI/API say which |
| A streamed response is written as several growing records | Snapshots are grouped by request identity and merged to the latest totals, never summed |
| Prices change and some requests cannot be priced | Cost is stored as integer microdollars; **`NULL` means unpriced, never `0`**. Dollar totals cover priced rows only and always show coverage (`412 of 430 priced`) |
| Replays, restarts, and copied files must not double-count | Identity is `(source, event_key)` in an ordinary table; key claims and bulk writes happen in **one transaction** |
| Time-series volume | TimescaleDB hypertable, binary `COPY` for batch writes, continuous aggregates (1 min / 1 h / 1 day) |
| There is no authentication | Loopback by default, Host/Origin allowlisting against DNS rebinding, and a documented gateway model for anything beyond localhost |
| Transcripts contain prompts and code | A strict **privacy allowlist**: only usage fields and hashed identifiers are persisted. Never prompts, responses, tool inputs, project names, or paths |
| An AI agent will be editing this codebase | Path-scoped rules, task skills, and hooks that block the mistakes that matter (see [AI-assisted workflow](#ai-assisted-development-workflow)) |

## Planned features

- Import existing Claude Code history from `~/.claude/projects` (read-only mount, backfill, then a 5-second poll with durable per-file offsets)
- Live capture through Claude Code's OpenTelemetry export (`POST /v1/logs`, OTLP/HTTP JSON) with a bounded in-memory queue
- Manual upload of a completed session with a preview step (10 MiB / 50,000 record limits, 10-minute preview expiry)
- Dashboard: requests, tokens, estimated cost, per-model breakdown, source picker, coverage, ingestion status
- Read-only MCP server at `/mcp`: `get_spend_breakdown`, `get_daily_spend`, `find_spend_spikes`, `run_report`
- One `docker compose up`: TimescaleDB plus a single app container serving the API and the compiled client

## Architecture

```
Claude Code OTLP   ─► POST /v1/logs ─► bounded queue ─► batch writer ─┐
~/.claude/projects ─► collector (5 s poll) + checkpoints ──────────────┼─► api_requests (hypertable)
Manual JSONL       ─► preview ─► import (first write wins) ────────────┘          │
                                                            spend_1m ─► spend_1h ─► spend_1d
                                                                  │
                                              dashboard (Next.js UI) ◄┴─► /mcp (read-only, fixed SQL)
```

Key properties:

- **One process, two containers.** A single Next.js app serves the UI, the API, the ingest endpoint, the MCP endpoint, and the background workers. The other container is TimescaleDB.
- **Atomic ingestion.** Replay-key claims and the binary `COPY` run in one transaction, so a failure leaves neither rows nor keys and retries are safe.
- **Exact windows.** Queries read continuous aggregates for complete buckets and raw rows for partial edge buckets, so a requested range is exact even while aggregates are catching up.
- **Read-only by construction.** MCP tools run fixed SQL in read-only transactions with a 5-second statement timeout and a row cap. Arbitrary SQL is not accepted.

Full detail: [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md). Product and protocol notes: [`docs/TECH-REFERENCE.md`](docs/TECH-REFERENCE.md).

## Security model

TokenScope has **no built-in authentication**. That is a deliberate scope decision, and the design compensates for it:

- Binds `127.0.0.1`; Docker ports are published as `127.0.0.1:HOST:CONTAINER`
- Host and Origin allowlists on every route (DNS-rebinding and cross-site defense), no wildcard CORS
- Privacy allowlist at the parser; secrets never logged; the Claude projects folder is mounted read-only and Claude credentials are never mounted
- Anything beyond localhost must sit behind an authenticated gateway
- A startup guard will refuse a non-loopback bind without gateway configuration

Read [`SECURITY.md`](SECURITY.md) for the threat model, controls, and known limitations.

## Tech stack

| Layer | Choice |
| --- | --- |
| App | Next.js (App Router), TypeScript (strict), `output: 'standalone'` |
| Database | PostgreSQL + TimescaleDB (hypertable, continuous aggregates) |
| Bulk writes | Binary `COPY` (`pg` + `pg-copy-streams`) |
| Validation | Zod |
| Protocol | MCP over HTTP, OTLP/HTTP JSON |
| Packaging | Docker Compose |
| Tests | Vitest, disposable TimescaleDB container for database tests |

## Design decisions

Settled and still-open decisions are recorded, with reasons, in [`docs/DECISIONS.md`](docs/DECISIONS.md). A few that matter most:

1. **Behavior and schema follow a reference implementation (`m-jovanovic/tokenscope`, .NET + React); no code is copied.** This is a re-implementation in Next.js, re-derived from the documented behavior.
2. **MCP is served in-app over HTTP**, not as a separate stdio process, so it shares the database pool and the same Host/Origin checks.
3. **Replay protection lives outside the hypertable**, because a hypertable unique index must include the time column and an event's timestamp can change.
4. **Costs are estimates.** The rate card is dated, hand-edited, and never fetched automatically.

## Repository layout

```
CLAUDE.md             Project context and invariants for AI agents
SECURITY.md           Threat model and controls
docs/                 Architecture, tech reference, environment, glossary, decisions
.claude/
  rules/              Path-scoped engineering rules
  skills/             Repeatable procedures (migrations, rate card, MCP reports, ...)
  hooks/              Guardrails that block known-bad actions
  commands/           Slash commands (commit, review-tests)
  settings.json       Permissions and hook wiring
.env.example          Configuration template (placeholders only)
```

Planned, not yet created: `db/migrations/`, `fixtures/` (synthetic samples), `docker-compose.yml`, `Dockerfile`.

## AI-assisted development workflow

The repository is set up so an AI coding agent works inside the same constraints as a careful engineer:

- **`CLAUDE.md`** states nine invariants (sources stay separate, `NULL` is not zero, identity, privacy, read-only MCP, loopback, ...) and where each kind of knowledge is recorded.
- **Rules** in `.claude/rules/` load only when matching files are touched: ingestion, pricing, database, MCP, network security, Next.js, API routes, frontend, infrastructure, testing, plus an always-on general rule.
- **Skills** in `.claude/skills/` encode procedures: `add-migration`, `update-rate-card`, `add-mcp-report`, `add-ingestion-parser`, `verify-ingestion`, `security-review`.
- **Hooks** in `.claude/hooks/` mechanically block destructive volume removal, destructive SQL, force-pushes, modification of source transcripts, unprefixed port publishing, all-interface binds, wildcard CORS, reads of `.env`, write SQL in MCP code, `cost ?? 0`, and test watch mode. They are heuristics, tested with 60 cases, and are a safety net, not a substitute for review.
- **Build plan** in `docs/plan/`: twelve steps with owned files. `/build-step` gives each step a builder and a separate reviewer, and hooks keep both inside the plan.
- **Commands**: `/commit` produces Conventional Commits and never pushes; `/review-tests` audits the suite.

## Getting started

Not runnable yet. When the scaffold lands, the intended flow is:

```bash
cp .env.example .env        # set a local database password
docker compose up -d --build
# dashboard: http://127.0.0.1:5299
claude mcp add --transport http tokenscope http://127.0.0.1:5299/mcp
```

The `claude mcp add` command is untested against a live Claude Code session so far.

### Live capture (OpenTelemetry)

Claude Code can send each API request to TokenScope as it happens. Add these to Claude Code's environment or settings (the `env` block of `settings.json`), then restart Claude Code:

```bash
CLAUDE_CODE_ENABLE_TELEMETRY=1
OTEL_LOGS_EXPORTER=otlp
OTEL_EXPORTER_OTLP_PROTOCOL=http/json
OTEL_EXPORTER_OTLP_LOGS_ENDPOINT=http://127.0.0.1:5299/v1/logs
```

Requests then appear under the `live` source within a few seconds. Notes:

- Do not enable prompt or tool-detail logging on the Claude Code side; TokenScope reads only usage attributes and ignores the rest.
- Events wait in a bounded in-memory queue (10,000 rows) before they are written. **Events still in memory are lost if the process crashes**; the code drains for up to 10 seconds on `SIGTERM`, but Next.js's own `SIGTERM` handler exits first under `next start` and the standalone server, so **queued live events can be lost on shutdown** until the packaging step sets `NEXT_MANUAL_SIG_HANDLE` and exits explicitly after the workers stop. When the queue is full, `/v1/logs` answers 503 with `Retry-After` and the exporter retries.
- `live` and `claude-local` can describe the same requests. Sources are never merged, so look at one at a time and do not add them together.
- Compressed bodies and protobuf are refused. Queue depth and refused batches are shown by `GET /api/ingestion/status`.

Commands and variables are specified in [`docs/ENVIRONMENT.md`](docs/ENVIRONMENT.md).

## Roadmap

- [x] Architecture, security model, and decision log
- [x] Engineering rules, skills, hooks, and tested guardrails
- [x] Resolve open decisions (bind guard, package manager, UI library, test runner)
- [x] Scaffold: Next.js app, lint, build plan and its enforcement
- [ ] Foundation and database: shared contracts, migration runner, first migrations
- [ ] Ingestion: parser, replay protection, binary `COPY` writer, local collector
- [ ] Pricing: dated rate card and cost calculation
- [ ] Rollups: continuous aggregates and exact-window queries
- [ ] Dashboard and ingestion status
- [ ] MCP tools and `verify:ingestion` end-to-end checks
- [ ] Live OTLP source and manual import

## Limitations (by design)

- Costs are estimates, not invoices; subscription plans do not map to per-token cost.
- The live queue is in memory; events not yet written are lost on a crash.
- Session formats change between Claude Code versions; coverage should be verified on your own data.
- No retention policy yet. Single replica only.

## License

Not yet chosen. Until one is added, all rights are reserved.
