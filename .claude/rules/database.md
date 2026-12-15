---
paths:
  - "db/**"
  - "src/server/db/**"
  - "src/server/mcp/**"
---

# Database rules

- Parameterized queries only. Dynamic identifiers (table, column, bucket size) come from fixed allowlists, never from request input.
- `api_requests` is a hypertable partitioned by `event_time` (daily chunks). Do not add a unique constraint on it that omits `event_time`. Replay protection lives in `request_keys` with primary key `(source, event_key)`.
- Bulk writes use binary `COPY` plus key claims in one transaction. Do not loop single-row inserts for ingestion.
- Rollups are continuous aggregates: `spend_1m`, `spend_1h`, and `spend_1d` (built on the hourly aggregate). Every aggregate groups by `source`. Queries read aggregates for complete buckets and raw rows for partial boundary buckets.
- After backfill or import, explicitly refresh the affected historical range. Do not rely on the refresh policy alone.
- Migrations:
  - Ordered, append-only files in `db/migrations/`. Never edit an applied migration; add a new one.
  - Applied under an advisory lock so concurrent starts do not race.
  - No destructive statements (`DROP`, `TRUNCATE`, column type rewrites on the hypertable) without an explicit note and a backup step in the PR.
  - Changing a continuous aggregate means a new aggregate or a documented rebuild. Follow the `add-migration` skill.
- Pool: bounded size, statement timeout on every pool. MCP and dashboard reads use a read-only role/transaction.
- Treat the DB timezone as UTC. Bucket boundaries are UTC.
- Never log SQL parameters that could contain identifiers, attribution, or connection strings.
