---
paths:
  - "src/server/ingestion/**"
  - "src/app/v1/**"
  - "fixtures/**"
---

# Ingestion rules

- Every record carries a `source` (`live`, `claude-local`, `history`, `demo`). Never write one source's rows under another's name, and never reconcile across sources.
- Identity is `(source, event_key)`. `event_key` is a hash of request identity; fall back to message identity only when request identity is absent. The session id is not part of it: a resumed or copied session repeats requests under another session id. Records with no usable identity are skipped and counted, never stored.
- Claim keys in `request_keys` and write rows with binary `COPY` inside **one transaction**. Never write rows without claiming keys, or keys without rows.
- Persist only allowlisted usage fields. Parsers build a new object from an allowlist; they never spread or clone the input record. No prompts, responses, tool inputs, raw payloads, project names, or paths.
- Unknown shapes and non-usage lines are skipped and counted. Never throw on a single bad line, never evaluate content.
- Collector:
  - Open session files read-only. Never modify, move, or delete them.
  - Persist offsets keyed by hashed file identity. Wait on an incomplete trailing line.
  - Truncated or replaced file → rescan under replay protection.
  - Growing snapshots merge token totals (never double-add); the collector may replace earlier usage for a request. Manual import is first-write-wins. Keep these two behaviors separate and explicit.
  - Refresh historical aggregates after collection; expose "pending refresh".
- Live path: bounded queue, retryable rejection on overflow, no unbounded buffering. Document that unpersisted events are lost on crash; do not claim durability.
- Bounds: manual import ≤ 10 MiB and ≤ 50,000 records, preview expires after 10 minutes, `/v1/logs` has a body size cap.
- Fixtures are synthetic. Never copy real transcript lines into `fixtures/`, tests, or comments.
- Any change here must pass the `verify-ingestion` skill checks: backfill, append, growing snapshot, incomplete line, replay, restart recovery, pricing, aggregate equality.
