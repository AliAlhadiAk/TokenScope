# 12 Packaging

Skill: `security-review`, over the whole project this time.

## Goal

Someone with Docker and a clone gets a working dashboard with their own history from the README alone. After this step the application can be shipped: one `pnpm stack:up` gives a hardened two-service stack on loopback that survives restarts and stops without losing queued live events.

## Contracts

- `docker-compose.yml` has exactly two services, `timescaledb` (from 02, unchanged except where listed below) and `app`.
- The app image listens on `8080` inside and is published as `127.0.0.1:${TOKENSCOPE_PORT:-5299}:8080`. The database stays on `127.0.0.1:${TOKENSCOPE_DB_PORT:-55432}:5432`.
- Compose sets `TOKENSCOPE_PUBLISHED_LOOPBACK=true` on `app`, which satisfies the bind guard from 03.
- Compose builds `DATABASE_URL` from `TOKENSCOPE_DB_*`. The host is the service name `timescaledb`, port `5432`, without TLS, because the traffic stays on the Compose network.
- The projects folder `${TOKENSCOPE_CLAUDE_PROJECTS:-~/.claude/projects}` is bind-mounted `:ro` at `/usage/claude`. Compose sets `LocalUsage__Enabled=true` and `LocalUsage__ClaudePath=/usage/claude`. **[verify]** that Compose expands `~` in a bind source on Windows, macOS and Linux; if not, `pnpm env:init` users must set an absolute path, and the README says so.
- Migrations run at app start (`migrateThenStartWorkers`, from 06), from `join(process.cwd(), "db", "migrations")`. The runtime image therefore has `db/migrations` under its working directory.
- Stop behavior is D28: the image sets `NEXT_MANUAL_SIG_HANDLE=true`. On SIGTERM, `workers.ts` drains the live queue for at most 10 seconds, closes the pool, and **exits 0**, also when stopping fails. Compose `stop_grace_period` is longer than that drain (20 s).
- Everything else follows `.claude/rules/infrastructure.md`.

## Tasks

1. **SIGTERM exit (`src/server/workers.ts`).** `onSigterm` currently calls `stopWorkers()` and never exits. Under `NEXT_MANUAL_SIG_HANDLE=true`, Next no longer exits on its own, so the container would wait until SIGKILL. Make `onSigterm` await `stopWorkers()` and then call `process.exit(0)` in a `finally`. Add a hard ceiling (`SHUTDOWN_HARD_LIMIT_MS`, 15 s) after which it exits anyway. Log `workers.stopped` or `workers.stop_failed` with an error code only. Export the handler (or a `shutdown(exit)` seam) so it can be tested without killing the test process.
2. **Dockerfile**, three stages on a pinned `node:24.<minor>-bookworm-slim` image with its digest, recorded in `docs/TECH-REFERENCE.md`:
   - `deps`: `corepack` with pnpm `11.24.0`, `pnpm install --frozen-lockfile`.
   - `build`: `NEXT_TELEMETRY_DISABLED=1 pnpm build`.
   - `runtime`:
     - Copy `.next/standalone`, `.next/static` into `.next/static`, and `db/migrations`. There is no `public/` folder today, so copy it only if it exists.
     - Set `NODE_ENV=production`, `PORT=8080` and `NEXT_MANUAL_SIG_HANDLE=true`.
     - Set `HOSTNAME=0.0.0.0` with the `in-container-bind` marker comment on the line above.
     - Run as the `node` user (uid 1000), with `CMD ["node", "server.js"]`. Use no shell form, so SIGTERM reaches Node.
   - No `HEALTHCHECK` in the image: Compose owns it.
3. **`.dockerignore`**: exclude `.env*` (keep `.env.example` out too: the image needs none), `.git`, `node_modules`, `.next`, `.claude`, `fixtures`, `tests`, `docs`, `coverage`, `*.log` and `tsconfig.tsbuildinfo`. Check the build context with `docker build --no-cache` and a listing step, then remove the listing.
4. **Compose `app` service**, using the contracts above plus:
   - `build: .`, `restart: unless-stopped`, and `depends_on: timescaledb: condition: service_healthy`.
   - `read_only: true`, `tmpfs: [/tmp]`, `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `mem_limit: 512m` and `stop_grace_period: 20s`.
   - A healthcheck with `node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"`, which needs no curl in the image. The Host check must accept `127.0.0.1:8080` from inside the container, or the healthcheck sends `Host: localhost:${TOKENSCOPE_PORT}`. Pick one and note it in `docs/TECH-REFERENCE.md`.
   - Remove the "app service is added in step 12" comment.
5. **`package.json`**: `smoke:stack` currently points at `scripts/smoke-stack.ts`. Change it to `node scripts/smoke-stack.mjs`; the script talks only HTTP and Docker, so it needs no `src/` imports. Keep `stack:down` as `docker compose stop`.
6. **`scripts/smoke-stack.mjs`**, the end-to-end test:
   - **Setup.** Use the project name `tokenscope-smoke-<random>` and pick two free loopback ports. Generate a random DB password. Pass both through the process environment and never write `.env`.
   - **Isolation.** Point `TOKENSCOPE_CLAUDE_PROJECTS` at a temp copy of `fixtures/transcripts`. Use a Compose override file that puts the database on `tmpfs` instead of the named volume.
   - **Checks, in order:**
     1. `up -d --build --wait`.
     2. `/api/health` returns 200.
     3. Poll `/api/summary?source=claude-local` until the fixture totals appear, and assert the exact request count.
     4. One MCP `tools/call` on `/mcp` returns `source: claude-local`.
     5. One OTLP post from the fixture export returns 200, and `source=live` shows it.
     6. A foreign `Host` gets 403.
     7. `docker compose port` shows `127.0.0.1` for both services.
     8. The container user is not root, and writes to `/` and to `/usage/claude` fail.
   - **Restart.** Post an OTLP event, then `restart app` at once. Totals must survive and the live event must be present: that is the D28 drain. Then `stop`/`start` and check the totals again.
   - **Teardown.** Always runs (`finally`, plus SIGINT): `docker compose -p <that name> down`, and only for that project name. The tmpfs database needs no volume removal, so `-v` is never used.
   - Print each check as `PASS`/`FAIL`. Exit non-zero on any failure, saying which check failed.
7. **CI (`.github/workflows/`)**: add a `smoke` job on `ubuntu-latest` that runs `pnpm install --frozen-lockfile` and `pnpm smoke:stack`, using the same pinned actions as the existing jobs and a 20-minute timeout.
8. **Docs** (free files, same branch):
   - `README.md`: replace the "scaffolded" status and the planned features with the real setup:
     - `pnpm env:init`, then `pnpm stack:up`, then open `http://127.0.0.1:5299`.
     - The Claude Code telemetry variables, the MCP `claude mcp add` command and `TOKENSCOPE_CLAUDE_PROJECTS`.
     - `pnpm stack:down`, and backing up the volume with `pg_dump` through `docker compose exec` (never by deleting it).
     - Costs as API-equivalent estimates, and a screenshot from `pnpm demo:seed` data.
   - `docs/ENVIRONMENT.md` and `.env.example`: Compose-set values, and the Windows path note for `TOKENSCOPE_CLAUDE_PROJECTS`.
   - `docs/TECH-REFERENCE.md`: the Node image pin, the healthcheck Host choice and the `~` expansion finding.
   - `CLAUDE.md` Status: step 12.
9. **Security review**: run the `security-review` checklist over the whole repository and write the findings and their resolutions to `docs/SECURITY-REVIEW.md`. Anything not fixed in this step gets an entry in `docs/DECISIONS.md`.

## Tests

- `src/server/workers.test.ts`: SIGTERM calls the exit seam with 0 after a clean stop. It also calls it with 0 when `stopWorkers` rejects, and when the drain exceeds the hard limit (fake timers).
- `pnpm smoke:stack` is the end-to-end test. Run it locally and in CI.
- `docker compose config` shows the `127.0.0.1:` prefix on both ports, `read_only: true` and `:ro` on the projects mount. The smoke script asserts this from `docker compose config --format json`.

## Done when

- `pnpm step verify` passes on the branch. That covers `pnpm check`, `pnpm build` and `pnpm smoke:stack`.
- `pnpm test:db` and `pnpm verify:ingestion` still pass.
- `pnpm stack:down` followed by `pnpm stack:up` on the real stack keeps the data. The coordinator checks this with the user's consent, because it is their stack.
- The README steps were followed literally on a clean clone, into a fresh directory, under a non-default project name.
- The security review is recorded, with no open high-severity finding.

## Out of scope

Publishing images, hosting, TLS, a bundled gateway, and more than one replica. Fixes to finished steps go on `fix/` branches (see below), not here.

## Ship checklist (coordinator, after merge)

1. `fix/dashboard-nested-p`, separate from this step because step 08 is done:
   - `Bounds` renders a `<p>` inside `CardDescription`'s `<p>`. React reports a hydration mismatch on every dashboard load.
   - Render `Bounds` as a `<span>`, and add a test asserting no nested `<p>`.
2. `pnpm step done 12` on `main`.
3. Full run on `main`: `pnpm check`, `pnpm test:db`, `pnpm verify:ingestion`, `pnpm build` and `pnpm smoke:stack`.
4. Manual pass on the real stack:
   - Dashboard for all four sources.
   - `/import` preview and commit into `history`.
   - One MCP question from Claude Code.
   - Live telemetry arriving from Claude Code.
5. Choose a license (`docs/DECISIONS.md` > Open). Until then the repository is "all rights reserved".
