# Decisions

Status key: **Settled** (user confirmed), **Delegated** (the user asked Claude to decide on 2026-12-15; say so to change one), **Open** (needs an answer).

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
| D9 | pnpm is the package manager | Scaffolded with pnpm; `pnpm-lock.yaml` is committed. Do not mix managers |
| D10 | Vitest is the test runner | `pnpm test` runs `vitest run`; `passWithNoTests` until the first test lands |

## Delegated

P and Q numbers refer to the earlier proposals, which other files still cite.

| # | Decision | Why |
| --- | --- | --- |
| D11 | **Loopback bind guard** (P1, Q10: yes). The standalone server refuses a non-loopback bind unless `TOKENSCOPE_PUBLISHED_LOOPBACK` or `TOKENSCOPE_GATEWAY` is set | Cheap protection for an API without authentication. The compose signal keeps the container working |
| D12 | Workers start from `instrumentation.ts`, single replica (P2) | No custom server to maintain |
| D13 | `pg` with `pg-copy-streams` and our own small binary encoder (P3) | Neither candidate encodes rows. Only four column types are needed |
| D14 | Reads run as `tokenscope_reader`, a `NOLOGIN` role set with `SET LOCAL ROLE` (P4) | Same protection as a second login, without a second password. Own-database users need `CREATEROLE` |
| D15 | Host and Origin allowlist on every route (P5) | Blocks DNS rebinding and cross-site requests |
| D16 | `live` ships, after `claude-local` (P6) | Local history is useful first, and `live` reuses its writer |
| D17 | Ordered SQL migrations under an advisory lock (P7) | Reviewable schema |
| D18 | Tailwind, shadcn/ui, Recharts | Components live in the repository, and nothing loads at runtime |
| D19 | `noUncheckedIndexedAccess` and `exactOptionalPropertyTypes` stay on | Already on in the scaffold |
| D20 | ESLint with type-aware rules is the only lint tool. No formatter in v1 | Lint covers correctness and invariants. Formatting can be added later without code changes |
| D21 | Inline `eslint-disable` comments have no effect | An agent cannot silence a rule. Exceptions go in `eslint.config.mjs` |
| D22 | `pnpm env:init` generates `.env` with a random password | No shared default credential |
| D23 | `demo` data ships as a script that runs only by hand | Needed for UI work and screenshots |
| D24 | No retention policy in v1 | Usage rows are small, and deleting history should be a choice |
| D25 | Growing snapshots are replaced whole, never merged field by field | A mix of two snapshots has a cost that matches neither |
| D26 | Optional attribution is not collected in v1 | It can hold private names, and no v1 view uses it |
| D27 | The build follows `docs/plan`, one branch and one owner per step | Lets agents work in parallel without overwriting each other |
| D28 | Live events in the in-memory queue survive a normal stop | The image sets `NEXT_MANUAL_SIG_HANDLE=true`, and `onSigterm` in `workers.ts` drains the queue for up to 10 seconds, closes the pool and exits 0, even if stopping fails. A crash or SIGKILL still loses queued events |

## Open

- License. Until one is chosen, all rights are reserved. This one is yours to decide.
