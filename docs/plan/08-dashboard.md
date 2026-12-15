# 08 Dashboard

Skill: `dataviz`, before any chart code.

## Goal

One page answers "what did I use, what did it roughly cost, and how sure is that number?" for one source at a time.

## Contracts

The URL is the state: `/?source=claude-local&range=7d`, or `from` and `to` for a custom range. A missing or invalid value falls back to `claude-local` and 7 days. Server Components call the functions from 07 directly; nothing on the page fetches from the browser except the status line, which polls `/api/ingestion/status`.

That route arrives with step 06, which can finish later than this one. Until then the status line shows "Collector status unavailable", which is also its real error state.

## Tasks

1. **Header:** source picker, range picker, and the exact range with "UTC".
2. **Figures:** requests, tokens by type, and estimated cost with its coverage, such as `~$12.34 · 412 of 430 priced`.
3. **Usage over time:** one chart with a switch between cost and tokens. Partial buckets look different, and the tooltip gives exact values and coverage.
4. **Models:** a sortable table with requests, tokens, cost, and coverage.
5. **Unpriced models:** shown when there are any, with request counts, and a line saying their cost is not in the total.
6. **Status line:** last scan and "Totals are updating" while a refresh is pending.
7. Each panel has its own loading skeleton, its own error with a retry, and an empty state that says what to do, such as how to turn the collector on.
8. **`scripts/demo-seed.ts`** writes 60 days of generated `demo` rows with a fixed seed, some of them unpriced. It runs only by hand, and it never writes another source.

## Tests

- An unpriced total renders as `unpriced`, never `$0`. Coverage appears next to every dollar figure.
- Changing the source keeps the range and drops the old data.
- Invalid URL values fall back without an error.
- Empty, error, and loading states of each panel.
- The chart's table alternative has the same values as the chart.

## Done when

- With demo data, the page was opened in a browser in light and dark, at 375 px and 1440 px, and with the keyboard only. The report includes screenshots.
- The browser's network panel shows requests to this app only.

## Out of scope

The import page (11), budgets, alerts, exports, and any view across sources.
