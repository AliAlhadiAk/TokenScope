---
description: Review the working tree and create clean Conventional Commits (never pushes)
argument-hint: "[optional hint about the intent of the change]"
allowed-tools: Bash(git status:*), Bash(git diff:*), Bash(git log:*), Bash(git add:*), Bash(git commit:*), Bash(git branch:*), Bash(git switch:*), Bash(git restore --staged:*)
---

# Commit

Turn the current working tree into a small series of reviewable commits. Do **not** push, open a pull request, force anything, or rewrite published history. Pushing is a separate step the user asks for.

Optional hint from the user: $ARGUMENTS

## Steps

1. **Inspect.** Run `git status`, `git branch --show-current`, `git diff --stat`, and `git log --oneline -10`. Learn the existing message style from the log.
2. **Branch check.** If on `main`/`master` and the repository already has commits, create a topic branch first (`feat/...`, `fix/...`, `docs/...`, `chore/...`). The initial commits of a new repository may go on `main`.
3. **Safety scan before staging.** Read the diff and refuse to stage if it contains any of:
   - `.env` files other than `.env.example`, key material, tokens, or inline passwords
   - Real Claude transcripts or anything copied from `~/.claude/projects` (prompts, responses, session ids, project names, local paths)
   - Files larger than expected, build output, `node_modules`
   Tell the user what you found and stop.
4. **Split by intent.** One logical change per commit. Typical split: schema and its migration; ingestion code and its tests; docs; tooling. Never mix a refactor with a behavior change. Stage by explicit path (`git add <paths>`), never `git add -A` or `git add .`.
5. **Verify before committing code.** Run the checks that exist (`pnpm check`). For ingestion, pricing, schema, or aggregate changes also run `verify:ingestion`. Do not commit code you have not run. If a check does not exist yet, say so in your report.
6. **Write the message** (format below), then commit with a heredoc so formatting is preserved.
7. **Report.** Show `git log --oneline` for the new commits, and list anything left uncommitted and why.

## Message format (Conventional Commits)

```
<type>(<scope>): <imperative summary, 50 chars or fewer, no trailing period>

<body: wrap at 72. Explain WHY and the trade-off, not a file list.
Mention invariants touched and how they are still upheld.>

<footer: BREAKING CHANGE:, Refs:, and the attribution trailer from the session>
```

- **Types:** `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `ci`, `chore`, `revert`.
- **Scopes:** `ingestion`, `pricing`, `db`, `mcp`, `api`, `ui`, `security`, `infra`, `claude` (project AI context and hooks), `docs`.
- Summary in the imperative: "add replay protection", not "added" or "adds".
- Body is required for anything non-trivial: what problem, why this approach, what was rejected, how it was verified.
- A breaking schema or API change uses `!` after the scope and a `BREAKING CHANGE:` footer.
- Do not describe the diff ("update file X"). The diff already says that.
- Do not mention the user's name, email, machine paths, or anything private.

## Guardrails

- On a `step/*` branch, run `pnpm step check` too: it lists files outside the step.
- Never `--no-verify`, never `--amend` a commit that was already pushed, never `git reset --hard`, never force-push.
- Never commit with failing checks to "fix later".
- If a hook or check blocks you, fix the cause. Do not bypass it.
