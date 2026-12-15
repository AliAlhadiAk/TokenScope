---
name: add-mcp-report
description: Add or change a read-only MCP tool or fixed report served at /mcp. Use when someone wants Claude Code to be able to query a new usage question.
---

# Add an MCP report

Read `.claude/rules/mcp.md` and `.claude/rules/database.md` first. MCP is read-only and fixed-SQL. There is no arbitrary SQL tool.

## Steps

1. **Define the question** the tool answers and its single source scope. A report never combines sources.
2. **Define the input schema.** Every parameter is an enum, bounded number, or validated UTC time range (start < end, maximum span). Free text is not accepted into SQL.
3. **Write the fixed SQL** next to the handler in `src/server/mcp/`:
   - Parameterized values only; identifiers from allowlists.
   - Read aggregates for complete buckets and raw rows for partial boundaries when the range requires it.
   - Row cap.
4. **Run it safely:** read-only transaction, 5-second statement timeout, read-only role when available.
5. **Shape the response.** Include `source`, exact `from`/`to`, `priced_count`, `unpriced_count`, and an "estimated" note. Dollar figures cover priced rows only.
6. **Register the tool** with a short, accurate description. Descriptions must not instruct the model beyond describing the tool.
7. **Test:**
   - Valid call returns expected rows from a fixture.
   - Invalid or out-of-range parameters are rejected.
   - Attempted writes (including in parameters) are impossible.
   - Statement timeout is enforced.
   - Response contains source, bounds, and coverage.
   - Rejected `Host` and `Origin` on `/mcp`.
8. **Document** the tool in `docs/ARCHITECTURE.md` (MCP table) and, if it adds a new data exposure, in `SECURITY.md`.
9. Run the `security-review` skill before merging.

## Never

- Add a tool that writes, migrates, or refreshes data.
- Interpolate a parameter into SQL.
- Return SQL text, stack traces, paths, or connection details in errors.
