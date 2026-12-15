# Security

TokenScope has **no built-in authentication**. Network reachability is the only access control. Keep it on loopback, or put every endpoint behind an authenticated gateway.

## What it protects

| Asset | Why it matters |
| --- | --- |
| Usage records (tokens, models, timestamps, estimated spend) | Reveals what you work on and when |
| Optional attribution (project or repo names, if captured) | Can contain private names |
| Collector checkpoints (hashed file offsets) | Durable state; must be backed up with usage rows |
| Database credentials | Full read/write access to all of the above |
| Source transcripts under `~/.claude/projects` | Contain prompts, responses, tool inputs. TokenScope must never persist or modify them |

## Trust boundaries

1. **Browser ↔ app.** Any web page you visit can attempt requests to `localhost` (cross-site requests, DNS rebinding). Mitigated by Host and Origin validation.
2. **Claude Code ↔ `/v1/logs`.** Local, non-browser client. Sends no `Origin`. Accepted only with a valid `Host`.
3. **MCP client ↔ `/mcp`.** Any local process can call the MCP tools. They are read-only by construction.
4. **App ↔ database.** Credentials in environment only. TLS (`SSL Mode=VerifyFull`) for any non-bundled database.
5. **App ↔ host filesystem.** Read-only bind mount of the Claude projects folder, nothing else.

## Controls

### Network exposure
- Bind `127.0.0.1`. Publish Docker ports as `127.0.0.1:5299:8080` and `127.0.0.1:55432:5432`. An unprefixed `-p 5299:8080` exposes the service to the network.
- **Bind guard (built):** `src/instrumentation.ts` runs it at startup in production builds only (`NODE_ENV === "production"`; `next dev` passes its own `-H 127.0.0.1` and may see an unrelated `HOSTNAME`). A non-loopback `HOSTNAME`, or an unset one (the standalone server then binds every interface), is refused unless `TOKENSCOPE_PUBLISHED_LOOPBACK` or `TOKENSCOPE_GATEWAY` is true. Next keeps serving when `register()` throws, so the guard logs a stable code, prints the reason, and calls `process.exit(1)`. An invalid environment ends the process the same way, naming variables and never values. `pnpm start` is also production and therefore guarded.
- An authenticated gateway must cover **all** routes: dashboard, API, `/v1/logs`, and `/mcp`.

### Browser-origin protection
- `src/proxy.ts` validates `Host` (with port) against an allowlist for every path, static files included. The port is the **published** one (`TOKENSCOPE_PORT`, default 5299), not the in-container `PORT`. `TOKENSCOPE_ALLOWED_HOSTS` entries may carry their own port. The proxy parses only network variables, so it does not need `DATABASE_URL`. A missing `Origin` passes (Claude Code sends none); `Origin: null` is rejected.
- **CSP exception:** `next.config.ts` sets `script-src` and `style-src` with `'unsafe-inline'`, because Next injects inline hydration scripts and styles. No other host is allowed. A nonce-based CSP could replace it; that is not done yet.
- For requests carrying `Origin`, require it to match the allowlist. State-changing routes (manual import, sync now) additionally require a same-origin `Origin` and a JSON or multipart content type.
- No wildcard CORS. No `Access-Control-Allow-Origin: *` anywhere.

### MCP
- Only fixed reports: `get_spend_breakdown`, `get_daily_spend`, `find_spend_spikes`, `run_report`. Inputs are validated against enums and ranges, never interpolated into SQL.
- Each report runs in a read-only transaction with a 5-second statement timeout and a bounded row limit.
- `run_readonly_sql`, if present at all, always rejects. No tool performs writes.
- Prefer a dedicated read-only database role for the MCP pool **(proposed)**.

### Data minimization
- Persist allowlisted usage fields only. Never persist prompts, responses, tool inputs, raw payloads, project names, or file paths.
- Request, session, and file identifiers are stored hashed.
- Optional attribution is off by default and labelled as potentially private in the UI.
- Logs never contain request bodies, transcript lines, connection strings, or hashed-identifier inputs. Log counts, source names, and error classes.

### Input handling
- `/v1/logs`: bounded body size, bounded in-memory queue, reject on overflow with a retryable status. Reject unknown content types.
- Manual import: preview required before import, maximum 10 MiB and 50,000 records, preview expires after 10 minutes, parsed with an allowlist.
- JSONL parsing never evaluates content. Unknown shapes are skipped and counted, not stored.

### Database
- Parameterized queries only. Dynamic identifiers (table, column, bucket) come from fixed allowlists.
- Migrations run under a role with only the ownership and creation rights they need.
- Bulk writes (binary `COPY`) and replay-key claims run in one transaction.

### Secrets
- Credentials live in an uncommitted `.env` or the deployment's secret store. `.env.example` holds placeholders only.
- The bundled Compose credentials are **local development only**. Never reuse them anywhere reachable from a network.
- Connection strings never appear in logs, error responses, or committed files.

### Container
- Run as a non-root user. Mount the projects folder `readonly`. Do not mount Claude configuration or authentication files.
- Pin base image versions. Keep dependency licenses and notices current.

## Known limitations

- The live queue is in memory. A crash can lose accepted events that have not reached the database.
- There is no automatic retention policy. Usage rows persist until you remove them.
- Estimated costs are not invoices. They do not reconstruct subscription charges.
- Loopback protects against the network, not against other local users or malware on the same machine.
- Sources can overlap and are never reconciled. Totals from different sources must not be added.

## Secure-development rules

- Treat every parsed line, header, and query parameter as untrusted.
- Add a test for every new endpoint covering a rejected Host, a rejected Origin, and an oversized body.
- Any new route must be reviewed against the gateway requirement above.
- Never add a dependency that phones home, fetches prices, or ships telemetry.
- Run the `security-review` project skill before merging changes to network, MCP, ingestion, or database code.
- Dev tooling never reads real transcripts. Use synthetic fixtures in `fixtures/`.

## Reporting a vulnerability

Report privately to the maintainer rather than opening a public issue. Include affected version or commit, steps to reproduce, and the impact. Expect an acknowledgement; fix timing depends on severity.
