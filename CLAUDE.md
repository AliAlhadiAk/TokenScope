# TokenScope

Tracks Claude Code requests, tokens, and **estimated** API costs. Next.js app backed by TimescaleDB. Imports local Claude Code history, follows new requests, and exposes read-only MCP tools so usage can be queried from inside Claude Code.

`m-jovanovic/tokenscope` (.NET 10 + React) is the **design reference for behavior and schema only**. Do not port or copy its code. Re-derive behavior from `docs/ARCHITECTURE.md` here.

## Status

Scaffolded: Next.js (App Router, TypeScript strict, `src/`) with pnpm. Step 01 added dependencies, shared contracts (`src/lib`), env, logging, UI primitives and CI. Step 02 added migrations, the pools, read-only transactions and the Docker test database. Step 03 added the Host/Origin guard, bind guard and API envelope. Step 04 added the dated rate card. Step 05 added the binary COPY writer and the pending-range refresh. Step 07 added the exact-window queries and read API. Step 08 added the dashboard (`/`, URL-driven source and range, status line, `pnpm demo:seed`). Step 09 added the read-only MCP tools at `/mcp`. Step 06 added the transcript parser, the local collector, the worker loop started from `instrumentation.ts`, `GET /api/ingestion/status` and `verify:ingestion`. Step 10 added OTLP ingest at `/v1/logs`, the bounded live queue and its drain loop. Step 11 added manual import (`/import`, `POST /api/import/preview` and `/commit`, previews held in memory). The build follows `docs/plan/README.md`: twelve steps, each with a plan, a branch, and owned files. Hooks block application code outside its step. Decisions are in `docs/DECISIONS.md`, and override any **(proposed)** tag that remains elsewhere. When you scaffold or change something, update this file and `docs/` in the same change.

## Invariants (never break these)

1. **Sources stay separate.** `live`, `claude-local`, `history`, `demo` can describe the same requests. Never sum, merge, or deduplicate across sources. Every total, chart, and MCP response is scoped to one source and says which.
2. **Costs are estimates.** Stored as integer microdollars. `NULL` means unpriced, never `0`. Reported cost wins if the record has one; otherwise the dated rate card in code. Unknown models, unsupported modifiers, and ambiguous cache-write duration stay `NULL`. Dollar totals cover priced rows only; token and request counts include unpriced rows. Rates are never fetched automatically.
3. **Identity is `(source, event_key)`.** Replay protection lives in the ordinary `request_keys` table, not in the hypertable (unique constraints on a hypertable must include the time column, and an event's timestamp can change).
4. **Privacy allowlist.** Persist only allowlisted usage fields plus hashed request/session/file identifiers. Never store prompts, responses, tool inputs, raw records, project names, or local paths.
5. **MCP is read-only.** Fixed SQL reports, read-only transactions, 5-second statement timeout. Arbitrary SQL is rejected. No write tools, ever.
6. **Loopback by default.** There is no authentication. Bind `127.0.0.1`; publish Docker ports as `127.0.0.1:HOST:CONTAINER`. Non-loopback requires an authenticated gateway and the startup guard enforces it (D11).
7. **Source files are never modified.** `~/.claude/projects` is mounted and opened read-only.
8. **Every response carries context:** source, time bounds, and priced/unpriced coverage.
9. **Parameterized SQL only.** Dynamic identifiers come from fixed allowlists.

## Architecture in brief

```
Claude Code OTLP → bounded in-memory queue → batch writer ─┐
~/.claude/projects → collector + checkpoints (5 s poll) ───┼→ api_requests (hypertable) → spend_1m/1h/1d → dashboard + /mcp
Manual JSONL → preview → import (first write wins) ────────┘
```

- Ingest endpoint: `POST /v1/logs` (OTLP/HTTP JSON). MCP endpoint: `/mcp` over HTTP, served by this app (no separate stdio server).
- Two Compose services: `timescaledb` and `app`. The app serves the API and compiled client. Ports bind loopback: app `5299`, database `55432`.
- Full detail: `docs/ARCHITECTURE.md`. Security model: `SECURITY.md`.

## Stack

- Next.js (App Router), TypeScript strict, `output: 'standalone'` for the container.
- PostgreSQL driver with binary `COPY` for bulk writes: `pg` + `pg-copy-streams` with a small encoder (D13).
- Long-lived workers (collector, queue drain) started from `instrumentation.ts` under `NEXT_RUNTIME === 'nodejs'` (D12).
- All DB-touching route handlers set `export const runtime = 'nodejs'` and `export const dynamic = 'force-dynamic'`.

## Layout

```
src/app/            routes: dashboard UI, api/*, v1/logs, mcp
src/server/ingestion/   live queue, local collector, manual import, parsers
src/server/db/          pool, migrations runner, queries, COPY writer
src/server/pricing/     rate card + cost calculation
src/server/mcp/         fixed-SQL reports and tool registry
src/server/security/    host/origin checks, bind guard
db/migrations/      ordered SQL migrations
fixtures/           synthetic JSONL and OTLP samples (never real transcripts)
scripts/            start, verify-ingestion
docs/               ARCHITECTURE.md, DECISIONS.md
.claude/            rules, skills, hooks, settings
```

## Commands (`package.json`; stack commands are planned)

`dev`, `build`, `start`, `typecheck`, `lint`, `test`, `check` (all three), `step`, `db:migrate`, `verify:ingestion`, `stack:up`, `stack:down` (never with volume removal; see hooks).

## Working agreements

- Build with `/build-step <id>`. Run `pnpm step status` to see what is ready. Do not work around a plan, lint, or hook refusal: report it, and the plan changes on `main`.
- Before changing ingestion, pricing, schema, MCP, or network code, read the matching file in `.claude/rules/`. Use the project skills in `.claude/skills/` for those tasks.
- Never read or edit `.env*` (except `.env.example`) and never read real transcripts under `~/.claude/projects`. Use `fixtures/`. A hook and deny rules enforce this.
- Never run `docker compose down -v`, drop or truncate tables, or force-push. Hooks block these.
- Tests use synthetic fixtures. Ingestion changes must pass replay, restart-recovery, and growing-snapshot checks.
- Prefer small vertical slices: a route, its SQL, and its types together. No generic repository or mediator layer.
- If a request would break an invariant above, stop and say so instead of working around it.

## Where things are recorded

Update the matching file in the same change. Do not leave knowledge only in a conversation.

| You changed or learned... | Record it in |
| --- | --- |
| A rule every change must follow | `CLAUDE.md` invariants (only if it is truly inviolable) or `.claude/rules/general.md` |
| Behavior of one area (ingestion, pricing, schema, MCP, network, UI, infra) | The matching `.claude/rules/<area>.md` |
| Schema, data flow, endpoints | `docs/ARCHITECTURE.md` (and `api-routes.md` route table) |
| How a product or protocol behaves, a version pin, a gotcha | `docs/TECH-REFERENCE.md` (tag unverified facts **[verify]**) |
| A port, env var, path, or command | `docs/ENVIRONMENT.md` and `.env.example` |
| A new term | `docs/GLOSSARY.md` |
| Order, scope, or file ownership of build work | `docs/plan/` (on `main`) |
| A decision, or a proposed default awaiting an answer | `docs/DECISIONS.md` |
| A repeatable procedure | A new skill in `.claude/skills/` |
| A mistake that must never recur and can be detected mechanically | A hook in `.claude/hooks/` plus a test case |

## Docs map

| File | Purpose |
| --- | --- |
| `SECURITY.md` | Threat model, controls, privacy, secure-development rules |
| `docs/ARCHITECTURE.md` | Data flow, schema, ingestion, pricing, queries, deployment |
| `docs/TECH-REFERENCE.md` | How Claude Code data, TimescaleDB, binary COPY, MCP, Next.js, Docker behave for this project; pinned versions; troubleshooting table |
| `docs/plan/` | Build plan: order, one plan per step, `steps.json`, enforcement |
| `docs/ENVIRONMENT.md` | Ports, env vars, paths, planned commands |
| `docs/GLOSSARY.md` | Exact vocabulary (source, request, snapshot, priced, coverage, ...) |
| `docs/DECISIONS.md` | Settled decisions, proposed defaults, open questions |
| `.claude/rules/general.md` | Always loaded: code quality, TypeScript, errors, logging, definition of done |
| `.claude/rules/*.md` | Others are path-scoped: ingestion, pricing, database, mcp, network-security, nextjs, api-routes, frontend, infrastructure, testing |
| `.claude/skills/*/SKILL.md` | Repeatable procedures for this project |
| `.claude/agents/*.md` | `step-builder` and `step-reviewer`, started by `/build-step` |
| `.claude/hooks/*.mjs` | Guardrails wired up in `.claude/settings.json` |
