# 09 MCP

Skills: `add-mcp-report`, `security-review`.

## Goal

Claude Code can answer questions about your usage through four read-only tools.

## Contracts

| Tool | Input | Returns |
| --- | --- | --- |
| `get_spend_breakdown` | `source`, `from`, `to`, `limit` | Totals per model |
| `get_daily_spend` | `source`, `from`, `to` | Totals per UTC day |
| `find_spend_spikes` | `source`, `from`, `to`, `bucket` (`hour` or `day`), `threshold` (1.5 to 10, default 3) | Buckets above the threshold times the median |
| `run_report` | `report` (`unpriced_models`, `token_mix`, `busiest_hours`), `source`, `from`, `to` | The named report |

Each tool returns JSON text with the `ReportContext` from 01 and the rows. `source` is required, so the model has to choose one. All inputs are strict: an unknown key is an error.

## Tasks

1. `src/app/mcp/route.ts` uses the SDK's web-standard Streamable HTTP transport, without sessions **[verify]** class name and Next.js compatibility. If only the Node transport fits, write a thin adapter. `GET` and `DELETE` return 405.
2. Cap the body at 256 KiB. The Host and Origin checks from 03 already apply; test them here too.
3. Reuse the functions from 07. New SQL goes beside its tool in `src/server/mcp/`, as static text inside `withReadOnly`.
4. Spikes compare against the median of nonempty buckets in the range, on priced cost, and need at least five such buckets. With fewer, return no spikes and say why.
5. Cap every result at 500 rows and say when rows were cut.
6. Descriptions state what the tool returns and that costs are estimates. They contain no other instructions.
7. Errors are the stable codes from 03. Add the exact `claude mcp add` command to the README after running it.

## Tests

- `initialize`, `tools/list`, and each tool, through HTTP requests.
- A missing source, an unknown key, a reversed range, and SQL text in every string field.
- A slow query is cancelled at 5 seconds and returns an error without SQL in it.
- Every tool's result has a source, bounds, and coverage, and only rows of that source.
- A foreign Host, a foreign Origin, and an oversized body.
- Spikes: a clear spike, a flat series, too few buckets, and only unpriced rows.

## Done when

- A real Claude Code session, connected to a server with demo data, answered "which model cost the most last week?" with numbers that match the dashboard.

## Out of scope

Writes of any kind, free-form SQL, resources, and prompts.
