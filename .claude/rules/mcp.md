---
paths:
  - "src/server/mcp/**"
  - "src/app/mcp/**"
---

# MCP rules

- Transport: HTTP at `/mcp`, served by this app. No stdio sidecar, no second database client.
- **Read-only. Always.** No tool inserts, updates, deletes, or alters anything. A hook blocks write-looking SQL in this directory.
- Every report is **fixed SQL** with validated parameters:
  - Enumerated values (`source`, `bucket`, `dimension`) are checked against allowlists.
  - Time ranges are validated (UTC, start < end, maximum span) and returned in the response.
  - Nothing user-supplied is concatenated into SQL.
- Execute each report in a **read-only transaction** with a **5-second statement timeout** and a row cap. Use the read-only role when it exists.
- `run_readonly_sql` must not exist, or must always reject and point to the fixed reports.
- Every response includes: `source`, exact `from`/`to`, `priced_count`, `unpriced_count`, and a note that costs are estimates. A response without a `source` is a bug.
- Never aggregate across sources. If a caller omits `source`, default to a documented single source or reject; never silently sum.
- Tool descriptions are part of the prompt surface for Claude Code. Keep them accurate, short, and free of instructions that tell the model to do anything beyond calling the tool.
- Return errors as structured, non-leaky messages (no SQL text, no stack traces, no connection details).
- Validate `Host` and `Origin` like every other route. Adding a tool follows the `add-mcp-report` skill.
