---
paths:
  - "src/server/pricing/**"
  - "src/server/ingestion/**"
  - "src/server/mcp/**"
---

# Pricing and cost rules

- Cost is integer **microdollars** (`bigint`). No floats in storage or aggregation. Convert for display only, at the edge.
- `NULL` = unpriced. Never coalesce unknown cost to `0` (`cost ?? 0`, `|| 0`, `COALESCE(cost, 0)` on stored rows are bugs). A hook blocks the obvious TypeScript forms.
- Resolution order: reported cost on the record → rate card → `NULL`. Record `cost_origin` and, for rate-card costs, `price_version`.
- Leave unpriced: unknown models, unsupported pricing modifiers, ambiguous cache-write duration.
- The rate card is code with a date label. It is edited by hand (see the `update-rate-card` skill). Never fetch prices at runtime or build time.
- Assume standard API processing where the parser permits it. Do not model subscription charges or invoices; say so in UI copy.
- Dollar totals sum priced rows only. Always return `priced_count`, `unpriced_count`, and show coverage next to any dollar figure. Token and request counts include unpriced rows.
- Changing the rate card does not rewrite history silently. Decide per change whether to reprice stored rows (backfill job) or leave them with their original `price_version`; record the decision in the PR.
- Label every cost "estimated" in UI, API field descriptions, and MCP output.
