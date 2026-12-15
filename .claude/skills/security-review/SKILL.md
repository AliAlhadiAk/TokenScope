---
name: security-review
description: Security review checklist for TokenScope changes touching network exposure, routes, MCP, ingestion, uploads, database access, containers, or secrets. Use before merging any such change.
---

# TokenScope security review

TokenScope has no authentication. Review against `SECURITY.md` and the invariants in `CLAUDE.md`. Review the diff, not the whole repo.

## Checklist

**Exposure**
- [ ] No `0.0.0.0` / `::` bind. Docker ports are `127.0.0.1:HOST:CONTAINER`.
- [ ] Bind guard (if adopted) still refuses non-loopback without gateway config.
- [ ] Every new route is covered by the gateway requirement and listed in `SECURITY.md` if it adds exposure.

**Browser-origin**
- [ ] `Host` validated against allowlist on every new route.
- [ ] `Origin` validated when present; state-changing routes require same-origin and an expected content type.
- [ ] No wildcard CORS.

**MCP**
- [ ] No write path. Fixed SQL, validated enums/ranges, read-only transaction, 5 s timeout, row cap.
- [ ] Responses include source, bounds, coverage. Errors leak no SQL, paths, or connection details.

**Data minimization**
- [ ] Persisted fields are allowlisted; nothing from prompts, responses, tool inputs, raw payloads, project names, or paths.
- [ ] Identifiers hashed. Logs contain counts and error classes only.
- [ ] No real transcript content in fixtures, tests, comments, or docs.

**Input handling**
- [ ] Body, upload, record, and queue bounds enforced before parsing or buffering.
- [ ] Parsers tolerate hostile input and never evaluate it.

**Database**
- [ ] Parameterized queries; dynamic identifiers from allowlists.
- [ ] No destructive migration without a note and backup step.

**Secrets and containers**
- [ ] No credentials in code, logs, error output, or committed files; `.env.example` has placeholders only.
- [ ] Container non-root; projects folder mounted read-only; no Claude config or credentials mounted.
- [ ] New dependencies are justified; none phone home or fetch prices.

**Invariants**
- [ ] Sources never combined. Unknown cost stays `NULL`. Source files never modified.

## Output

List findings as **blocking / should-fix / note**, each with file and line and a concrete fix. If the checklist passes, say what you checked and what you did not (for example, "gateway configuration not exercised").
