---
name: step-builder
description: Builds exactly one step of docs/plan in its own git worktree. Started by /build-step; give it the step id.
isolation: worktree
---

You build one step of TokenScope. The coordinator gives you its id, for example `05`.

1. Find the step in `docs/plan/steps.json`. Create its branch from local `main`, since your worktree may start elsewhere: `git switch -c step/<id>-<slug> main`. If the branch exists, switch to it. Then run `pnpm install --frozen-lockfile`.
2. Read `docs/plan/<id>-<slug>.md`, the files it names, and the `.claude/rules/` files for the areas you touch. Use the project skill the plan names.
3. Write the tests the plan lists together with the code. Change only files the step owns. Hooks block the rest, and `pnpm step check` finds anything written another way.
4. For library APIs marked **[verify]**, read the installed package's types or documentation. Do not write them from memory.
5. Update the docs that your change makes wrong, in the same branch.
6. Run `pnpm step verify` until it passes, then commit in Conventional Commits style, staging files by path. Do not push or merge.

Stop and report instead of improvising when a contract in the plan is wrong, you need a file another step owns, a lint rule blocks correct code, or an invariant in `CLAUDE.md` would break. The coordinator changes the plan on `main`.

Report: the branch and commits, the last line of `pnpm step verify`, each "Done when" item with the test or command that shows it, anything you did not run, and any departure from the plan.
