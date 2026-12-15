# Environment, ports, and paths

Single reference for configuration. `.env.example` mirrors this with placeholders. **Never read or edit the real `.env`.** Names marked **(proposed)** are not confirmed; change them here and in `.env.example` together.

## Ports

| Port | Where | Bound to |
| --- | --- | --- |
| `5299` | App (host side) → `8080` in container | `127.0.0.1` only |
| `55432` | TimescaleDB (host side) → `5432` in container | `127.0.0.1` only |
| `8080` | App inside the container | all interfaces **inside the container only** |
| `5432` | PostgreSQL inside the container | container network |

## Variables

| Variable | Used by | Default | Notes |
| --- | --- | --- | --- |
| `TOKENSCOPE_PORT` | compose, app | `5299` | Published host port. The app also reads it: the Host allowlist uses this port, not `PORT` |
| `TOKENSCOPE_DB_PORT` | compose | `55432` | Host port for the database |
| `TOKENSCOPE_DB_USER` | compose, app | `tokenscope` | Local development credential |
| `TOKENSCOPE_DB_PASSWORD` | compose, app | none | **Secret.** Set locally; never committed, never logged |
| `TOKENSCOPE_DB_NAME` | compose, app | `tokenscope` | |
| `DATABASE_URL` | app | required; `postgres://` or `postgresql://` URL, built from the above in compose | Own-database deployments set this directly. Use TLS `verify-full` when not local. Never logged; errors print the variable name only |
| `TOKENSCOPE_CLAUDE_PROJECTS` | compose | `~/.claude/projects` | Host path mounted read-only at `/usage/claude` |
| `LocalUsage__Enabled` | app | `false` | `true` or `false`. Turns the collector on. Names follow the reference repo |
| `LocalUsage__ClaudePath` | app | `/usage/claude` | Container path of the mounted folder |
| `HOSTNAME` | Next.js standalone | `0.0.0.0` in the container image, `127.0.0.1` for host dev | See `.claude/rules/infrastructure.md`. The bind guard runs in production builds only and refuses a non-loopback or unset value without a signal; it exits the process with status 1 |
| `PORT` | Next.js standalone | `8080` in the container | |
| `TOKENSCOPE_ALLOWED_HOSTS` | app | `localhost,127.0.0.1,[::1]` | Host header allowlist. Entries get `:TOKENSCOPE_PORT` unless they carry their own port. Extra hosts only behind a gateway |
| `TOKENSCOPE_GATEWAY` | app | unset | Set only when an authenticated gateway fronts every route; satisfies the bind guard |
| `TOKENSCOPE_PUBLISHED_LOOPBACK` | app | set by compose | Tells the bind guard the host publish is loopback, so an in-container `0.0.0.0` bind is acceptable |
| `NODE_ENV` | Next.js | `production` in the image | |

## Claude Code telemetry (set in Claude Code, not in TokenScope)

| Variable | Value | Notes |
| --- | --- | --- |
| `CLAUDE_CODE_ENABLE_TELEMETRY` | `1` | Turns telemetry on |
| `OTEL_LOGS_EXPORTER` | `otlp` | |
| `OTEL_EXPORTER_OTLP_PROTOCOL` | `http/json` | Required: `http://` endpoints default to protobuf, which `/v1/logs` refuses |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | `http://127.0.0.1:5299/v1/logs` | `POST /v1/logs`: JSON, at most 4 MiB, no compression. 200 `{}`; 503 with `Retry-After` when the queue is full |

## Paths

| Path | Purpose | Rule |
| --- | --- | --- |
| `~/.claude/projects` | Real Claude Code transcripts | Read-only mount. Never read by an agent, never copied into the repo |
| `/usage/claude` | In-container view of the above | `:ro` |
| `db/migrations/` | Ordered SQL migrations | Applied under an advisory lock |
| `fixtures/` | Synthetic JSONL and OTLP samples | Only place sample data lives |
| `.env` | Local secrets | Gitignored. Not readable by agents (hook + deny rules) |
| `.env.example` | Placeholder template | Placeholders only |

## Commands (planned)

| Command | Does |
| --- | --- |
| `pnpm dev` | Next.js dev server (Turbopack), for development only. Binds `127.0.0.1` |
| `pnpm build` / `pnpm start` | Production build / run. `start` binds `127.0.0.1` (`next start -H 127.0.0.1`) |
| `pnpm typecheck` / `pnpm lint` | Static checks (`tsc --noEmit`, ESLint with zero warnings) |
| `pnpm check` | Typecheck, lint, and tests |
| `pnpm step status` / `check` / `verify` / `done <id>` | Build-plan commands, see `docs/plan/README.md` |
| `pnpm test` | `vitest run` (exits; no watch) |
| `pnpm env:init` | A person runs this once: writes `.env` from `.env.example` with a random database password. Refuses if `.env` exists |
| `pnpm db:migrate` | Apply `db/migrations` to `DATABASE_URL` (or the `TOKENSCOPE_DB_*` values) |
| `pnpm test:db` | Schema tests against a disposable TimescaleDB container (needs Docker; no volume left behind) |
| `pnpm verify:ingestion` | Runs the ten ingestion scenarios against its own disposable TimescaleDB container (Docker required) with synthetic fixtures; one line per scenario, nonzero exit on any failure |
| `pnpm stack:up` | `docker compose up -d --build` (database only until step 12) |
| `pnpm stack:down` | `docker compose stop`. Never removes volumes (planned) |

Package manager: pnpm (see DECISIONS D9).

## Rules for changing configuration

- Adding a variable: add it here, in `.env.example`, and in the Zod schema in `src/server/env.ts` in the same change.
- `getEnv()` requires `DATABASE_URL` and throws without it, so call it lazily at runtime (a request, a worker start), never at module load or build time: `next build` runs without the variable.
- A variable that holds a secret is never printed, never in an error message, never in a client bundle, never in a test snapshot.
- Defaults must be safe: loopback, collector off, no credentials.
