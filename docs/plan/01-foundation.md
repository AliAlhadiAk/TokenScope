# 01 Foundation

## Goal

Everything the later steps share exists before they run in parallel: installed dependencies, the types that cross module boundaries, validated configuration, and logging.

## Contracts

`src/lib/contracts.ts` is pure, so both client and server import it. Token counts and microdollars are `number`, checked with `Number.isSafeInteger` where they enter.

```ts
export const SOURCES = ["live", "claude-local", "history", "demo"] as const;
export const sourceSchema = z.enum(SOURCES);
export type Source = z.infer<typeof sourceSchema>;

export type TokenCounts = {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;            // total, whatever its duration
  cacheWrite5m: number | null;   // null when the record does not say
  cacheWrite1h: number | null;
};

/** What every parser returns. */
export type UsageRecord = {
  eventKey: string;              // hashed
  eventTime: Date;
  sessionHash: string | null;
  model: string | null;
  tokens: TokenCounts;
  reportedCostMicrodollars: number | null;
  pricingModifiers: readonly PricingModifier[];  // anything that changes the standard price
};
export type PricingModifier = "batch" | "priority" | "fast" | "web-search" | "unknown";

export type Cost =
  | { microdollars: number; origin: "reported"; priceVersion: null }
  | { microdollars: number; origin: "rate-card"; priceVersion: string }
  | { microdollars: null; origin: null; priceVersion: null };

/** What the writer stores. */
export type UsageRow = Omit<UsageRecord, "reportedCostMicrodollars" | "pricingModifiers"> & {
  source: Source;
  cost: Cost;
};

export type ReportContext = {
  source: Source; from: string; to: string;
  pricedCount: number; unpricedCount: number; estimate: true;
};
```

- `src/server/identity.ts`: `hashId(kind: "request" | "message" | "session" | "file" | "event", ...parts: string[]): string`, the SHA-256 hex of `JSON.stringify([kind, ...parts])`. JSON keeps `("a", "bc")` and `("ab", "c")` distinct.
- `src/server/env.ts`: `getEnv(): Env`, parsed once and cached. Variables are those in `docs/ENVIRONMENT.md`, with `DATABASE_URL` as the only connection setting. Errors name the variable and never print its value.
- `src/server/log.ts`: `log.info|warn|error(event: string, fields?: LogFields)`, one JSON line each. `LogFields` values are numbers, booleans, and a closed set of string keys (`source`, `errorCode`, `reason`), so a path or body does not typecheck.
- `src/lib/format.ts`: `formatMicrodollars(value: number | null)` returns `~$12.34` or `unpriced`; `formatCount(value: number)`.

## Tasks

1. Install runtime packages: `zod`, `pg`, `pg-copy-streams`, `server-only`, `@modelcontextprotocol/sdk`, `recharts`, and what shadcn/ui needs. Dev packages: `tsx`, the type packages, Tailwind, Testing Library, `jsdom`. Later steps cannot edit `package.json`, so this list must be complete.
2. Add every script now, including ones whose file arrives later: `test:db` (`vitest run -c vitest.db.config.mts`), `db:migrate`, `env:init`, `verify:ingestion`, `demo:seed`, `stack:up`, `stack:down`, `smoke:stack`. Scripts that import `src/server` run as `tsx --conditions=react-server`, because `server-only` throws otherwise **[verify]**.
3. Set up Tailwind and shadcn/ui. Add button, card, select, table, tabs, dialog, skeleton, tooltip, and chart to `src/components/ui`. Use system fonts; nothing loads from another host.
4. In `vitest.config.mts`, alias `server-only` to its empty module and let `.test.tsx` files use jsdom.
5. Write the contract modules above. Add `tests/factories/usage.ts` with `makeUsageRecord` and `makeUsageRow`.
6. Add a GitHub Actions workflow that runs `pnpm check` and `pnpm build` on pull requests and `main`, with read-only permissions and actions pinned to a commit.
7. Align `.env.example` with `DATABASE_URL`, and fill in the version table in `docs/TECH-REFERENCE.md`.

## Tests

- `hashId`: stable across calls, different per kind, unambiguous part boundaries.
- `getEnv`: missing and malformed variables fail with the name and without the value; defaults are loopback and collector off.
- `formatMicrodollars`: `null` gives `unpriced`, `0` gives `~$0.00`, sub-cent amounts are visible.

## Done when

- `pnpm step verify` passes and the production build starts.
- A client component importing `@/server/env` fails lint and the build.
- `pnpm peers check` warnings are resolved or explained in `docs/TECH-REFERENCE.md`.

## Out of scope

Database connections, routes, and any page design.
