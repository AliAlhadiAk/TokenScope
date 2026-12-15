---
name: update-rate-card
description: Update the dated Claude API rate card used for cost estimates, or add support for a new model. Use when prices change, a new model appears in usage data, or cost coverage looks wrong.
---

# Update the rate card

Read `.claude/rules/pricing.md` first. The rate card is hand-edited code with a date label. Nothing fetches prices automatically.

## Steps

1. **Get prices from the official Anthropic pricing page** (or the user). Record the source URL and the date in the PR. Do not guess prices or copy them from third-party sites.
2. **Edit `src/server/pricing/`:**
   - Add or change model entries (input, output, cache read, cache write per tier, per million tokens).
   - Bump the date label (e.g. `2026-12-15`). This label is stored in `price_version`.
   - Keep unsupported cases explicit: unknown model, unsupported modifier, ambiguous cache-write duration → return `NULL`, never a fallback price.
3. **Convert to integer microdollars** at one place. No floating-point accumulation across rows.
4. **Add tests** with synthetic usage:
   - Reported cost wins over the rate card.
   - Known model priced correctly for each token type.
   - Unknown model stays `NULL`.
   - Ambiguous cache-write duration stays `NULL`.
5. **Decide on history.** Existing rows keep their original `price_version`. If the change should reprice old rows, write an explicit backfill job and note it in the PR. Do not silently rewrite history.
6. **Check coverage.** After the change, report priced vs unpriced counts per source on fixture data and on the dashboard.
7. **Update UI copy** only if the "estimated, not an invoice" wording is affected.

## Done when

- Tests pass, label bumped, source URL recorded, and the history decision is stated.
