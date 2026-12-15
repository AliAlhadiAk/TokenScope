# Decisions

Status key: **Settled** (user confirmed), **Proposed** (my default, unconfirmed), **Open** (needs an answer).

## Settled

| # | Decision | Notes |
| --- | --- | --- |
| D1 | Next.js, not .NET + React | The `m-jovanovic/tokenscope` repo is a design reference for behavior and schema only. Do not copy its code |
| D2 | TimescaleDB on PostgreSQL | Hypertable plus continuous aggregates |
| D3 | Sources stay separate | `live`, `claude-local`, `history`, `demo`. No cross-source dedupe, no combined totals |
| D4 | MCP served by the app over HTTP at `/mcp` | Read-only fixed-SQL tools. No separate stdio server |
| D5 | Costs are estimates; unpriced stays unpriced | Reported cost first, then dated rate card, else `NULL` |
| D6 | Local history comes from `~/.claude/projects` | Read-only mount, backfill then poll |
| D7 | Two Compose services; app serves API and compiled client | Loopback ports `5299` (app), `55432` (db) |
| D8 | No built-in authentication | Loopback or authenticated gateway |

## Proposed (confirm or change)

| # | Proposal | Why |
| --- | --- | --- |
| P1 | **Loopback bind guard:** refuse to start on a non-loopback address unless a gateway setting is present (Q10) | Cheap protection against exposing an unauthenticated API. The reference does not do this |
| P2 | Workers start from `instrumentation.ts` (Node runtime only), single replica | Route handlers cannot own long-running watchers. Alternative: custom server |
| P3 | Driver: `pg` + `pg-copy-streams`, or `postgres.js` | Needs binary `COPY` support. Pick one before writing the writer |
| P4 | Dedicated read-only DB role for MCP and dashboard reads | Defense in depth beyond read-only transactions |
| P5 | Host and Origin allowlist on every route | Blocks DNS rebinding and cross-site requests to localhost |
| P6 | Include the `live` OTLP source | Your brief did not mention it. The reference has it and it is the only low-latency source |
| P7 | Migrations as ordered SQL files, applied under an advisory lock | Keeps schema reviewable |

## Open

- Q10: accept the loopback guard (P1)? Answer yes or no. Design constraint found while writing the infra rules: inside the container the app must bind `0.0.0.0` for the port mapping to work, so the guard cannot reject that bind outright. It needs a signal that the host publish is loopback (`TOKENSCOPE_PUBLISHED_LOOPBACK`, set by compose) or a gateway setting (`TOKENSCOPE_GATEWAY`). See `.claude/rules/infrastructure.md`.
- Package manager: npm (assumed in commands and `settings.json` allow-list) vs pnpm.
- UI component library and styling (shadcn/ui + Tailwind proposed), chart library.
- Language/runtime strictness flags (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`) proposed in `general.md`.
- Test runner (Vitest vs Node test runner) and lint/format tooling.
- Database credentials strategy for the bundled Compose file (generated `.env` vs fixed local-dev defaults).
- Whether `demo` sample data ships in v1.
- Retention policy (reference has none).
- License.
