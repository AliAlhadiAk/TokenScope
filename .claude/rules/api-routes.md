---
paths:
  - "src/app/api/**"
  - "src/app/v1/**"
  - "src/app/mcp/**"
  - "src/server/api/**"
---

# API route rules

## Shape

- JSON in, JSON out. `Content-Type` is checked on every POST; mismatches return `415`.
- Every data response carries **context**, not just rows:
  ```ts
  type Context = {
    source: 'live' | 'claude-local' | 'history' | 'demo';
    from: string;            // ISO-8601 UTC, inclusive
    to: string;              // ISO-8601 UTC, exclusive
    pricedCount: number;
    unpricedCount: number;
    estimate: true;          // costs are always estimates
  };
  type Ok<T> = { context: Context; data: T };
  type Err = { error: { code: ErrorCode; message: string } };
  ```
- `source` is a required query parameter on every read route. No default of "all"; there is no "all".
- Cost fields are integer microdollars (`costMicrodollars`) or `null`. Never a float dollar amount in the API.

## Status codes

| Code | When |
| --- | --- |
| 200 | OK |
| 400 | Failed validation (`error.code = 'invalid_request'`) |
| 403 | Rejected Host or Origin |
| 404 | Unknown route or preview id |
| 410 | Preview expired |
| 413 | Body over the cap |
| 415 | Wrong content type |
| 422 | Parsed but nothing usable (all records skipped) |
| 429 / 503 | Queue full or database unavailable; send `Retry-After` so the client retries |
| 500 | Bug. Generic message, details only in the server log |

## Validation

- One Zod schema per route input, defined next to the route and exported for tests. Reuse shared primitives (`sourceSchema`, `isoRangeSchema`, `limitSchema`) from `src/server/api/schemas.ts`; do not inline `z.enum([...])` copies of the source list.
- Ranges: `from < to`, both UTC, maximum span and maximum bucket count enforced (return `400`, not a slow query).
- Limits and pagination: `limit` has a default and a hard maximum. Cursor pagination over offset for large series.
- Reject unknown keys on write-ish routes (`.strict()`); be lenient only where the producer is a third party you do not control (OTLP payloads), and then **allowlist-extract**, never pass through.

## Endpoints (planned)

| Route | Method | Purpose |
| --- | --- | --- |
| `/v1/logs` | POST | OTLP/HTTP JSON ingest, 4 MiB cap, no compression. Bounded queue; `200` with `{}` (what OTLP requires, not 202), or `503` with `Retry-After` when full |
| `/api/summary` | GET | Totals for a source and range, with coverage. Query: `source`, `from`, `to` (all required) |
| `/api/series` | GET | Time series for a source and range. Bucket chosen from the range length (`1m` up to 6 h, `1h` up to 14 d, else `1d`); optional `bucket` over 1,500 points is a 400. Points carry `partial` |
| `/api/models` | GET | Breakdown by model, largest first. Optional `limit` (default 50, max 500) |
| `/api/ingestion/status` | GET | Standard envelope, context for `claude-local`. `data.lastScanAt` (ISO UTC or null), `data.refreshPending` (boolean), last scan counts and skip reasons, last failures by code. No file names, paths, or hashes. `data.live` has the live queue `depth`, `capacity` and `refusedBatches` |
| `/api/import/preview` | POST | `application/x-ndjson`, streamed, at most 10 MiB and 50,000 non-blank lines (413). Returns preview id, counts, bounds, models, skips under context `history`. 422 when no usage record is found. Same-origin required (Origin must be present) |
| `/api/import/commit` | POST | `{ "previewId": uuid }`. Returns `inserted` and `alreadyKnown`. 404 unknown, 410 expired, 503 write failed (preview kept). Same-origin required |
| `/mcp` | POST (GET, DELETE: 405) | MCP, read-only, stateless, 256 KiB body cap |

Update this table when a route is added; the implementation is the authority, this is the index.
