# 11 Manual import

Skills: `verify-ingestion`, `security-review`.

## Goal

A person can upload a finished session file, see what it contains, and then import it under `history`.

## Contracts

| Route | Input | Returns |
| --- | --- | --- |
| `POST /api/import/preview` | The file as `application/x-ndjson`, at most 10 MiB | Preview id, record count, time range, models, priced and unpriced counts, skip counts |
| `POST /api/import/commit` | `{ "previewId": "..." }` | Inserted and already known counts |

Limits: 50,000 records per file, 10 minutes per preview, 5 previews at a time (the oldest is dropped). Preview ids come from `crypto.randomUUID()`.

## Tasks

1. Parse the stream line by line with `parseTranscriptLine`, so the raw file is never held whole or written to disk. A preview keeps usage rows only.
2. Group snapshots in the file first, keeping the largest as in 05, then write with `first-wins`. An earlier import of the same request stays as it is.
3. Both routes call `requireSameOrigin`. The sent file name is not read.
4. Commit removes the preview before it writes, so a double click imports once, and puts it back if the write fails. An expired preview is 410, and an unknown one 404.
5. The page at `/import` has a file picker, the preview, and the result with a link to the `history` view. It says the file should be a finished session, and that `history` is separate from the collected data.
6. Errors tell the person what to do, such as "This file is over 10 MB. The collector can read larger sessions."

## Tests

- A normal file, one with growing snapshots, one with no usage (422), and one that is not JSONL.
- One byte and one record over each limit, and a false `Content-Length`.
- Preview expiry with a fake clock, a sixth preview, and two commits at once.
- Importing the same file twice, and two files that share requests.
- A missing Origin and a foreign Origin are both refused.
- A failed write leaves nothing stored, and the preview can be committed again.

## Done when

- `pnpm verify:ingestion` still passes.
- The flow was completed in a browser with a synthetic fixture, including the expired and oversized cases.

## Out of scope

Several files at once, undoing an import, and formats other than session JSONL.
