---
paths:
  - "src/app/**/*.tsx"
  - "src/components/**"
  - "src/styles/**"
  - "src/app/**/*.css"
---

# Dashboard UI rules

The UI is a local analytics tool. Its job is to show spend honestly, not impressively.

## Honesty requirements (non-negotiable)

- **One source at a time.** A source picker is always visible. There is no "all sources" view and no total that spans sources. Switching source resets the view.
- **Every dollar figure is an estimate and shows its coverage.** Render as `~$12.34` with `priced/total requests` next to or under it (for example `412 of 430 priced`). Never render `$0.00` for unpriced data; render `unpriced` or `n/a`.
- Token and request counts include unpriced rows; dollar figures do not. Label which is which.
- Show the exact range and timezone of what is displayed. Partial buckets at range edges are marked.
- Show ingestion status: last collector scan, queue depth for `live`, and "pending refresh" while aggregates catch up. Data that may change is labelled as such.
- Show an unpriced-model list (model name, request count) so a missing rate-card entry is visible.

## Data and privacy

- The UI receives only aggregates and allowlisted fields from the API. It never needs, and must never display, prompts, responses, file paths, or project names.
- No third-party requests at runtime: self-host fonts and icons, no analytics, no CDN scripts. The CSP forbids them.
- Money formatting happens in one helper (`formatMicrodollars`) that takes integer microdollars or `null`. Token counts use one `formatCount` helper (compact notation with exact value on hover).

## Components

- Reuse a component library consistently once one is chosen **(open: shadcn/ui is the proposed default, see DECISIONS)**. Do not hand-roll buttons, inputs, tables, or dialogs when the chosen library has them.
- Server Components fetch; client components handle interaction (source picker, range picker, chart hover). Keep range and source in the URL (`?source=&from=&to=`) so views are linkable and back/forward work.
- Charts: follow the `dataviz` skill. One chart per question, labelled axes with units, accessible color pairs (never color-only encoding), tooltip with exact value and coverage, readable in light and dark.
- Tables are sortable, have a sticky header, and show a visible empty state.
- Loading: skeletons that match final layout. Errors: a message plus a retry, never a blank panel.

## Accessibility

- Semantic HTML, labelled controls, keyboard operable pickers and tables, visible focus, contrast meeting WCAG AA. Charts expose a data table alternative.
- Respect `prefers-reduced-motion` and `prefers-color-scheme`.

## Tests

- Component tests cover: unpriced renders as `n/a` not `$0`, coverage text appears beside dollars, source switch resets state, empty and error states.

## Implemented (step 08)

- Source and range pickers are plain links and a GET form (no script needed); `/?source=&range=` or `from`/`to` (ISO UTC) or `fromDay`/`toDay` (inclusive UTC days). Invalid values fall back to `claude-local` and `7d`.
- Panels are async Server Components in `src/app/page.tsx` (components cannot import server modules). Each catches its own query failure and renders `PanelError` with a retry.
- The status line expects `GET /api/ingestion/status` to return `{ data: { lastScanAt?: string | null, refreshPending?: boolean } }`; anything else shows "Collector status unavailable".
