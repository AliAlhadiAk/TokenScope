# 02 Database

Skill: `add-migration`.

## Goal

A fresh TimescaleDB migrates to the full schema, server code gets one write pool and one read-only path, and tests get a disposable database.

## Contracts

```ts
// src/server/db/pool.ts
export function getPool(): Pool;
export function withTransaction<T>(run: (client: PoolClient) => Promise<T>): Promise<T>;
export function closePool(): Promise<void>;

// src/server/db/read.ts: BEGIN READ ONLY, SET LOCAL ROLE tokenscope_reader, SET LOCAL statement_timeout = '5s'
export function withReadOnly<T>(run: (client: PoolClient) => Promise<T>): Promise<T>;

// src/server/db/migrate.ts
export function migrate(): Promise<{ applied: string[] }>;

// tests/harness/database.ts
export function startTestDatabase(): Promise<{ url: string; stop: () => Promise<void> }>;
```

The schema is the sketch in `docs/ARCHITECTURE.md` with these additions:

| Change | Reason |
| --- | --- |
| `api_requests.cache_write_5m_tokens`, `cache_write_1h_tokens` (nullable) | Durations price differently. Without them a stored row cannot be repriced |
| `request_keys.event_time` | Finds the stored row in its chunk without scanning every chunk |
| `collector_checkpoints.head_hash`, `head_length` | Detects a replaced file that is not shorter than the old one |
| `pending_refreshes (id, from_time, to_time)` | Written with the rows, so a crash before the aggregate refresh does not leave totals stale |
| No `attribution` column | v1 does not collect it, and it can hold private names |

## Tasks

1. **Runner.** Ordered files from `db/migrations/`, applied under `pg_advisory_lock`, recorded in `schema_migrations (name, checksum, applied_at)`. A changed checksum on an applied file is an error. Hash with normalized line endings.
2. **Statements outside a transaction.** Continuous aggregates cannot be created in a transaction block, and several statements in one query form an implicit one. A file that starts with `-- no-transaction` is split on lines reading `-- statement`, and each part is sent alone. Such files use `IF NOT EXISTS`, so a half-applied file can run again.
3. **Migrations.** `0001` extension, tables, hypertable, index. `0002` aggregates and refresh policies. `0003` the `tokenscope_reader` role (`NOLOGIN`), with `SELECT` on the tables and views, granted to the current user.
4. **Aggregates.** `spend_1m` and `spend_1h` over raw rows, `spend_1d` over `spend_1h`. Each groups by bucket, `source`, and `model`, and carries every token sum, `priced_cost_microdollars`, `priced_count`, and `unpriced_count`. Set `materialized_only = false`, so buckets not refreshed yet are still read from raw rows **[verify]** for the hierarchical view.
5. **Types.** Parse `int8` and `numeric` results to `number`, and throw above the safe-integer range instead of rounding.
6. **Test database.** `docker run --rm` with the pinned image, a random loopback port, a unique name, and `--tmpfs` for the data directory, so there is no volume to delete. One container per run and one database per test file. Fail with a clear message when Docker is not running.
7. **Compose.** `docker-compose.yml` with `timescaledb` only: pinned tag, loopback port, named volume, healthcheck, required password, and TimescaleDB telemetry off (`timescaledb.telemetry_level=off`).
8. **`scripts/env-init.mjs`** writes `.env` with a random password, and refuses when the file exists. A person runs it, since agents may not touch `.env`.
9. Add `pnpm test:db` to CI. Update the storage section in `docs/ARCHITECTURE.md`.

## Tests

In `tests/db/schema`, against the real database:

- Migrating twice applies nothing the second time. Two concurrent runs both succeed.
- An edited applied migration is refused. A `no-transaction` file that failed halfway completes on the next run.
- `withReadOnly` rejects `INSERT`, and cancels `pg_sleep(6)`.
- A row with a `NULL` cost raises `unpriced_count` and leaves the cost sum alone.
- The same event key is accepted for two sources and refused twice for one.

## Done when

- `pnpm test:db` passes from a clean checkout and leaves no container or volume behind.
- `pnpm db:migrate` works against the Compose database.

## Out of scope

Writing usage rows (05), report queries (07), and the app container (12).
