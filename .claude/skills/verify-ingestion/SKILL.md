---
name: verify-ingestion
description: Run the deterministic ingestion verification (backfill, append, growing snapshots, incomplete lines, replay, restart recovery, pricing, aggregate equality). Use after any change to ingestion, pricing, schema, or aggregates, and before merging them.
---

# Verify ingestion

Uses **synthetic fixtures and a disposable database only**. No real transcripts, no model requests, never the developer's data volume.

## Steps

1. **Start a disposable TimescaleDB** on a free loopback port with its own throwaway volume (project name distinct from the dev stack). Never reuse the dev volume. Never run `down -v` on the dev stack; remove only the disposable project's resources.
2. **Run** `npm run verify:ingestion` (planned script; if missing, create it as part of the change and keep it deterministic).
3. **Confirm each scenario passes:**
   1. Backfill of an existing session file
   2. Appended records picked up on the next scan
   3. Growing snapshots merge without double-counting
   4. Incomplete trailing line waits for completion
   5. Replay / copied file adds no new requests
   6. Restart recovery from persisted offsets
   7. Truncated or replaced file rescanned safely
   8. Pricing: reported wins, rate card applies, unknown stays `NULL`
   9. Aggregate equality: `spend_1m`/`1h`/`1d` totals equal raw rows per source and window
   10. Sources never combine
4. **Check coverage output:** priced vs unpriced counts per source look right.
5. **Tear down** the disposable resources you created, by name.
6. **Report** which scenarios ran, which passed, and anything skipped. If something could not run (for example Docker unavailable), say so plainly rather than reporting success.

## Failure handling

- Fix the cause; do not loosen the assertion or retry into green.
- If aggregate equality fails after a schema change, check refresh of the historical range before suspecting the writer.
