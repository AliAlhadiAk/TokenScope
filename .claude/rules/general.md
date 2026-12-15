# General engineering rules

Always loaded (no `paths:`). Path-specific rules add to these. Items marked **(proposed)** are unconfirmed defaults tracked in `docs/DECISIONS.md`.

## Process

- Read the matching rule in `.claude/rules/` and the relevant section of `docs/` before changing ingestion, pricing, schema, MCP, network, or deployment code.
- If a request would break an invariant in `CLAUDE.md`, stop and say so. Do not work around it.
- Smallest change that solves the problem. No speculative abstractions, no generic repository or mediator layer, no feature flags for hypothetical needs.
- When behavior, schema, env vars, ports, or commands change, update the matching doc **in the same change** (table in `CLAUDE.md` > "Where things are recorded").
- Do not run long-lived or interactive commands. Test runs must exit on their own: `vitest run`, never bare `vitest` or a watch script. Dev servers start in the background and are stopped by the process id you started.
- Never run `docker compose down -v`, drop or truncate tables, force-push, or apply destructive migrations without the user asking in that message.

## TypeScript

- `strict: true`, `noUncheckedIndexedAccess: true`, `exactOptionalPropertyTypes: true` **(proposed)**. No `any`; use `unknown` and narrow. No `@ts-ignore`; `@ts-expect-error` needs a reason and a link to the cause.
- `import type` for type-only imports. Explicit return types on exported functions.
- Prefer `type` over `interface` unless extending. Discriminated unions over boolean flags. `as const` objects over enums.
- Money and counts: integer microdollars and token counts travel as `bigint` or as `number` only after an explicit safe-integer check. Never as floats. Format to dollars only at the display edge.
- Time: store and pass UTC instants (`Date` or ISO-8601 with `Z`). Bucket boundaries come from SQL (`time_bucket`), not from client-side date math.
- Named constants for limits and thresholds (`MAX_IMPORT_BYTES`, `QUEUE_CAPACITY`, `STATEMENT_TIMEOUT_MS`). No magic numbers.
- Imports: external, then internal (`@/` alias), then type imports. No deep relative paths (`../../..`). `@/` maps to `src/` **(proposed)**.
- Files stay small: a module does one job; components under ~150 lines; functions under ~40 lines with at most 3 levels of nesting. Early returns over nested `else`.

## Comments and naming

- Name things so comments are not needed. Comment **why** (a constraint, a trade-off, a workaround), never **what**.
- JSDoc on exported functions of the public module surfaces (`pricing`, `ingestion`, `mcp`) with `@param`, `@returns`, `@throws`.
- No section-divider comments, no commented-out code, no `TODO` without an owner or an entry in `docs/DECISIONS.md`.
- Identifiers: `camelCase` values and functions, `PascalCase` types and components, `UPPER_SNAKE_CASE` constants, `kebab-case` file names except React components (`PascalCase.tsx`). SQL: `snake_case`, plural table names, columns carry units (`cost_microdollars`, `duration_ms`).

## Errors and logging

- Validate every external input (HTTP body, query string, uploaded file, JSONL line, env var) with Zod at the boundary. Parse, do not trust.
- Env vars are parsed once in `src/server/env.ts` with Zod; fail fast at startup with a message that names the variable and never prints its value.
- One bad record never aborts a batch: skip, count, and continue. One bad request never takes the process down.
- Catch only where you can act. Wrap with context, rethrow, or convert to a typed result. No empty `catch`.
- Client-facing errors are stable codes with short messages. Never include SQL, stack traces, file paths, hostnames, or connection strings.
- Logs are structured (JSON) and leveled. Log counts, durations, source, and error codes. **Never log** prompts, responses, record bodies, file paths, project names, session identifiers in the clear, or connection strings.

## Dependencies

- Add a dependency only when it removes real code or risk. Check that it is maintained, typed, and license-compatible. Pin through the lockfile and commit it.
- Package manager: whichever created the lockfile; do not mix managers **(open: choose one, see DECISIONS)**.
- No analytics, telemetry, fonts, or scripts fetched from third-party hosts at runtime. The app must work offline on loopback.

## Definition of done

1. Typecheck and lint clean.
2. Tests updated and passing (`vitest run`). Ingestion, pricing, schema, or aggregate changes also pass `verify:ingestion`.
3. No invariant weakened; security-sensitive changes reviewed with the `security-review` skill.
4. Docs and rules updated in the same change.
5. You state what you ran and what you did not. No claim of "works" without running it.
