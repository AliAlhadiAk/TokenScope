---
paths:
  - "**/*.test.ts"
  - "**/*.test.tsx"
  - "tests/**"
  - "fixtures/**"
  - "scripts/**"
---

# Testing rules

- **Run tests so they exit.** `npx vitest run` (all) or `npx vitest run path/to/file.test.ts` (one file). Never bare `vitest` or a watch script: it hangs the session. The `test` script in `package.json` must be `vitest run`; watch mode is a separate `test:watch` script for humans. A hook blocks bare `npx vitest`. **(Vitest proposed; runner not yet confirmed)**
- Update or add tests in the same change as the code. Delete tests made obsolete by the change; do not leave them skipped.
- Structure: Arrange/Act/Assert with blank lines, no `// Arrange` comments. Names state behavior (`it('keeps the larger token total when snapshots grow')`).
- Layout **(proposed)**: unit tests co-located as `*.test.ts` beside the module; database and end-to-end tests under `tests/`; factories under `tests/factories/` that build synthetic records with partial overrides.
- Use **synthetic fixtures** in `fixtures/`. Never copy real transcript lines, real session IDs, real project names, or real paths into tests, snapshots, or comments.
- Database tests run against a **disposable** TimescaleDB container with its own volume. Never point tests at the developer's data volume or at `55432` of a running dev stack.
- Required ingestion scenarios (all deterministic, no model requests):
  1. Backfill of an existing session file
  2. Appended records picked up on the next scan
  3. Growing snapshots merge without double-counting
  4. Incomplete trailing line waits for completion
  5. Replay and copied files do not add requests
  6. Restart recovery from persisted offsets
  7. Truncated or replaced file is rescanned safely
  8. Pricing: reported cost wins, rate card applies, unknown stays `NULL`
  9. Aggregate equality: rollup totals equal raw-row totals for the same window and source
  10. Sources never combine in any query
- Network tests: rejected Host, rejected Origin, oversized body, non-loopback bind (guard, if adopted).
- MCP tests: write SQL rejected, statement timeout enforced, response includes source, bounds, and coverage.
- Do not mock the database for ingestion or aggregate tests; mocks hide the replay and transaction behavior these tests exist to catch.
- A flaky test is a bug in the test or in the code. Do not retry it into green.
