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
| `TOKENSCOPE_PORT` | compose | `5299` | Host port for the app |
| `TOKENSCOPE_DB_PORT` | compose | `55432` | Host port for the database |
| `TOKENSCOPE_DB_USER` | compose, app | `tokenscope` | Local development credential |
| `TOKENSCOPE_DB_PASSWORD` | compose, app | none | **Secret.** Set locally; never committed, never logged |
| `TOKENSCOPE_DB_NAME` | compose, app | `tokenscope` | |
| `DATABASE_URL` **(proposed)** | app | built from the above in compose | Own-database deployments set this directly. Use TLS `verify-full` when not local. Never logged; errors print the variable name only |
| `TOKENSCOPE_CLAUDE_PROJECTS` | compose | `~/.claude/projects` | Host path mounted read-only at `/usage/claude` |
| `LocalUsage__Enabled` | app | `false` | Turns the collector on. Names follow the reference repo **(proposed)** |
| `LocalUsage__ClaudePath` | app | `/usage/claude` | Container path of the mounted folder |
| `HOSTNAME` | Next.js standalone | `0.0.0.0` in the container image, `127.0.0.1` for host dev | See `.claude/rules/infrastructure.md` |
| `PORT` | Next.js standalone | `8080` in the container | |
| `TOKENSCOPE_ALLOWED_HOSTS` **(proposed)** | app | `localhost,127.0.0.1,[::1]` (with port) | Host header allowlist. Extra hosts only behind a gateway |
| `TOKENSCOPE_GATEWAY` **(proposed)** | app | unset | Set only when an authenticated gateway fronts every route; satisfies the bind guard (if adopted) |
| `TOKENSCOPE_PUBLISHED_LOOPBACK` **(proposed)** | app | set by compose | Tells the bind guard the host publish is loopback, so an in-container `0.0.0.0` bind is acceptable |
| `NODE_ENV` | Next.js | `production` in the image | |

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
| `npm run dev` | Next.js dev server on loopback, for development only |
| `npm run build` / `start` | Production build / run |
| `npm run typecheck` / `lint` | Static checks |
| `npm run test` | `vitest run` (exits; no watch). `test:watch` is a separate script for humans |
| `npm run db:migrate` | Apply migrations |
| `npm run verify:ingestion` | Deterministic ingestion checks against a disposable database |
| `npm run stack:up` | `docker compose up -d --build` |
| `npm run stack:down` | `docker compose stop`. Never removes volumes |

Package manager is undecided (DECISIONS open items); commands above assume `npm`.

## Rules for changing configuration

- Adding a variable: add it here, in `.env.example`, and in the Zod schema in `src/server/env.ts` in the same change.
- A variable that holds a secret is never printed, never in an error message, never in a client bundle, never in a test snapshot.
- Defaults must be safe: loopback, collector off, no credentials.
