---
description: Review tests for gaps, redundancy, and quality against the project's testing rules
argument-hint: "[path to a test directory or file; defaults to the whole suite]"
allowed-tools: Read, Grep, Glob, Bash(npx vitest run:*), Bash(git diff:*), Bash(git status:*)
---

# Review tests

Act as a senior engineer reviewing the test suite. Read-only unless the user then asks for changes.

Scope: $ARGUMENTS (default: all `*.test.ts(x)` and `tests/`).

## Steps

1. Read the tests in scope and the source they cover. Read `.claude/rules/testing.md` first.
2. **Coverage gaps:** exported functions without tests, untested branches and error paths, missing edge cases (empty input, boundaries, `NULL` cost, unknown model, incomplete trailing line).
3. **Project-specific scenarios.** Confirm these exist where relevant: backfill, append, growing snapshots, incomplete line, replay and copied files, restart recovery, truncated or replaced file, pricing (reported wins, rate card, unknown stays `NULL`), aggregate equality, sources never combine, rejected Host/Origin, oversized body, MCP write SQL rejected, statement timeout.
4. **Redundancy:** tests that exercise the same path with trivially different inputs (use parameterized cases), duplicate assertions.
5. **Quality:** Arrange/Act/Assert, behavior-describing names, meaningful assertions (not just truthy), mocks reset, no mocked database for ingestion or aggregate tests, no real transcript data in fixtures, no `.skip`/`.only`, no flaky retries.
6. Run `npx vitest run` (never bare `vitest`) if tests exist, and report failures verbatim.

## Output

1. **Summary**: overall health in two or three sentences.
2. **Missing tests**: table of file, missing coverage, priority.
3. **Redundant tests**: table of test, reason, suggested action.
4. **Quality issues**: specific problems with a recommended fix.
5. **Files without tests**: which need them and which do not (types, constants).
6. **Verdict**: ship, fix first, or rework.

When asked to implement the fixes, make a short plan first, change tests in small steps, rerun `npx vitest run`, and check lint.
