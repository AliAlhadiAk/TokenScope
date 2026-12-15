---
description: Build one or more steps of docs/plan with a builder and a reviewer agent each
argument-hint: "[step ids, e.g. 02 03 04; defaults to every ready step]"
---

# Build plan steps

You are the coordinator. You own `main`, the plan, and the merges. You do not write application code.

Steps requested: $ARGUMENTS

1. Run `pnpm step status`. Take the requested steps, or every ready one. Refuse a step that still waits on another. `main` must be clean, because builders branch from its last commit; if it is not, stop and tell the user.
2. Read each step's plan. If it contradicts merged code, fix the plan on `main`, commit it, and tell the user before building.
3. Start one `step-builder` per step, at most three at a time, in one message. Give it only the step id and any change since the plan was written.
4. When a builder reports, start a `step-reviewer` with the step id and the worktree path. Send blocking findings back to the same builder with SendMessage, then review again. After two failed rounds, stop and bring the disagreement to the user.
5. When approved, show the user a short summary: what was built, what was verified, and what was not. Ask before merging.
6. Merge one step at a time from `main` with `git merge --no-ff step/<id>-<slug>`. Then run `pnpm install --frozen-lockfile` and `pnpm step done <id>`, which verifies the merged result, and commit `docs/plan/steps.json`.
7. Run `pnpm step status` and name the steps that are now ready. Do not start them unless the user asked for them.

If a builder reports a wrong contract, decide it once on `main`, update every plan that uses it, and tell the affected builders.
