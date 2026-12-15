# Build plan

Twelve steps take TokenScope from the scaffold to a working Compose stack. Each step has a plan in this folder, a branch, and a list of files it may change. `steps.json` holds the machine-readable part: dependencies, owned files, verification commands, and status.

## Order

| Step | Builds | Needs | Runs alongside |
| --- | --- | --- | --- |
| [01 foundation](01-foundation.md) | Dependencies, shared contracts, env, logging, CI | - | - |
| [02 database](02-database.md) | Migrations, pools, read-only transactions, test database | 01 | 03, 04 |
| [03 security](03-security.md) | Host and Origin checks, bind guard, body limits, API envelope | 01 | 02, 04 |
| [04 pricing](04-pricing.md) | Dated rate card, cost calculation | 01 | 02, 03 |
| [05 writer](05-writer.md) | Binary `COPY` encoder, transactional writer | 02 | 07 |
| [06 collector](06-collector.md) | Transcript parser, collector, workers, `verify:ingestion` | 03, 04, 05 | 08, 09 |
| [07 queries](07-queries.md) | Exact-window queries, read API | 02, 03 | 05 |
| [08 dashboard](08-dashboard.md) | UI, demo data | 05, 07 | 06, 09 |
| [09 mcp](09-mcp.md) | MCP tools at `/mcp` | 03, 07 | 06, 08 |
| [10 live](10-live.md) | OTLP ingest, bounded queue | 06 | 11 |
| [11 import](11-import.md) | Manual import with preview | 06, 08 | 10 |
| [12 packaging](12-packaging.md) | Container image, full stack, smoke test | 09, 10, 11 | - |

The product is first useful after 06, 07, and 08: your local history, in a dashboard. Live capture and manual import come later because they reuse the same writer.

## Working on a step

`/build-step 02 03 04` starts a builder per step, has a separate agent review each branch, and asks you before merging. To build a step yourself, create its branch from `main` (`step/02-database`) and follow the same plan.

| Command | Does |
| --- | --- |
| `pnpm step status` | Shows which steps are done, ready, or waiting |
| `pnpm step check` | Fails if the branch changed a file its step does not own |
| `pnpm step verify` | `check`, then typecheck, lint, tests, and the step's own commands |
| `pnpm step done 02` | On `main` after the merge: verifies again and records the step as done |

## What is enforced, and where

| Rule | Enforced by |
| --- | --- |
| Application code is not written on `main` while steps are open | `guard-plan` hook, on every edit |
| A step starts only when its dependencies are done and its plan is complete | `guard-plan` hook, `pnpm step check` |
| A step changes only the files it owns | `guard-plan` hook; `pnpm step check` also finds files written through the shell |
| A step cannot change the lint config, hooks, plan, or tooling tests | Same |
| A builder cannot finish while verification fails | `gate-step` hook, which sends the failure back once |
| Parallel steps never own the same file | `tests/tooling/plan-guard.test.ts` |
| Invariants that can be read from syntax | `eslint.config.mjs`; inline disable comments have no effect |

Hooks apply to Claude Code only, and a builder that fails twice is allowed to stop and explain. The check that counts is therefore `pnpm step done`, which runs on the merged code. CI repeats it from step 01 on.

## Changing the plan

Plans change on `main`, by the coordinator, with the user informed. When a contract changes, update every plan that uses it in the same commit. After a step is done, fix its files on a `fix/<name>` branch.

A step's plan needs the sections Goal, Contracts, Tasks, Tests, Done when, and Out of scope. Claims tagged **[verify]** must be checked against the installed version before they are coded.
