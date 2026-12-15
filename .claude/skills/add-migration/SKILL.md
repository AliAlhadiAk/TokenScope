---
name: add-migration
description: Add or change TokenScope database schema (tables, hypertable, indexes, continuous aggregates). Use whenever a task touches db/migrations, the api_requests hypertable, request_keys, collector checkpoints, or spend_1m/1h/1d.
---

# Add a migration

Read `.claude/rules/database.md` and `docs/ARCHITECTURE.md` (Storage) first.

## Steps

1. **State the change and why** in one sentence. Decide if it is additive (new column/table/index) or destructive (drop, type change, aggregate rebuild).
2. **Create the next file** in `db/migrations/` with an ordered numeric prefix, e.g. `0007_add_cache_write_tier.sql`. Never edit an already applied migration.
3. **Write idempotent-safe SQL** where possible (`IF NOT EXISTS`). The runner applies migrations under an advisory lock in order.
4. **Hypertable constraints:** do not add a unique index to `api_requests` that omits `event_time`. Uniqueness belongs in `request_keys (source, event_key)`.
5. **Continuous aggregates:**
   - Every aggregate groups by `source`.
   - Carry `priced_cost_microdollars`, `priced_count`, `unpriced_count`, and token sums.
   - Changing an aggregate means a new aggregate or a documented rebuild, plus refreshing the affected historical range.
   - `spend_1d` is built on `spend_1h`.
6. **Destructive change?** Stop and write a backup/rollback note in the PR description first. Never run `DROP`, `TRUNCATE`, or `docker compose down -v` against a dev volume to "test" it. Use a disposable container.
7. **Update the code** that reads or writes the changed columns: the `COPY` writer column list and order, parsers, queries, MCP reports, types.
8. **Update docs:** the schema sketch in `docs/ARCHITECTURE.md`, and `CLAUDE.md` if an invariant changed.
9. **Verify** on a disposable TimescaleDB: migrate from empty, migrate from the previous version with data, then run the `verify-ingestion` skill. Confirm aggregate totals equal raw-row totals per source.

## Done when

- Fresh install and upgrade both migrate cleanly.
- Aggregate-equality and replay tests pass.
- No invariant in `CLAUDE.md` is weakened.
