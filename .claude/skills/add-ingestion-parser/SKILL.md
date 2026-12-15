---
name: add-ingestion-parser
description: Add or change parsing of Claude Code usage records (session JSONL shapes or OTLP request events), including new model fields or format changes. Use when records are being skipped, miscounted, or a new record shape appears.
---

# Add or change a parser

Read `.claude/rules/ingestion.md` first. Claude's session format can change; parsers must be tolerant and allowlist-based.

## Steps

1. **Start from a synthetic sample.** Never paste a real transcript line into the repo, a test, or a comment. Write a minimal fixture in `fixtures/` that reproduces the shape. If the user supplies a real line, redact it into a synthetic equivalent first.
2. **Identify the identity.** Which fields give request identity (preferred) or message identity (fallback)? Hash them into `event_key`. If neither exists, the record is skipped and counted.
3. **Allowlist the fields.** Build a new object from named fields: timestamp, model, token counts by type, reported cost, optional attribution. Do not spread the input. Drop everything else, including text content and paths.
4. **Handle growing snapshots.** If several records describe one request, merge by identity and take the correct combination of token totals (do not double-add). Add a fixture with several snapshots.
5. **Handle bad input.** Unknown shapes, non-usage lines, and malformed JSON are skipped and counted, never thrown. Incomplete trailing lines wait.
6. **Cost fields.** Pass through reported cost when present; leave pricing to `src/server/pricing/`.
7. **Tests:** one fixture per shape; unknown shape skipped; snapshot merge; replay adds nothing; hashed identity stable across runs; no forbidden field appears in the persisted row.
8. **Run** the `verify-ingestion` skill.
9. **Update docs** if the supported shapes or skip categories changed.

## Done when

- Records of the new shape are counted exactly once, priced or `NULL` correctly, and nothing outside the allowlist is persisted.
