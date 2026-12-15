---
paths:
  - "Dockerfile"
  - ".dockerignore"
  - "docker-compose*.yml"
  - "compose*.yml"
  - "scripts/**"
  - "db/init/**"
---

# Infrastructure rules (Docker / Compose / scripts)

## Never automate destruction

- Never run `docker compose down -v`, `docker volume rm/prune`, or `docker system prune --volumes`. The database volume is the user's data. `stack:down` maps to `docker compose stop` or `down` **without** `-v`.
- Never start, stop, or rebuild the user's running stack unprompted. Start only stacks you created, with a distinct project name (`docker compose -p tokenscope-test ...`) and a throwaway volume, and stop those by name.
- Destructive migrations (drop column/table, retype) require an explicit user request in that message and a documented backup step.

## Compose

- Two services: `timescaledb` and `app`. No extra services without a decision in `docs/DECISIONS.md`.
- Ports: `127.0.0.1:${TOKENSCOPE_PORT:-5299}:8080` and `127.0.0.1:${TOKENSCOPE_DB_PORT:-55432}:5432`. Always the loopback prefix.
- **In-container bind.** Inside the container the Next.js standalone server must listen on all interfaces or the port mapping cannot reach it. Set it once, in the Dockerfile, with the marker comment on the line above (Dockerfile does not allow trailing comments; a `#` after `ENV` becomes part of the value):
  ```dockerfile
  # in-container-bind: reachable only through the 127.0.0.1 publish in compose
  ENV HOSTNAME=0.0.0.0
  ```
  The loopback guarantee comes from the host-side publish prefix, not from the container bind. The edit hook allows a `0.0.0.0` line only if that line or the one above carries `in-container-bind`.
- Consequence for the bind guard (DECISIONS P1): it must not reject `0.0.0.0` blindly, or the container fails to start. It needs an explicit signal that the host publish is loopback (for example `TOKENSCOPE_PUBLISHED_LOOPBACK=true` set by compose), and refuses a non-loopback bind without that signal or a gateway setting.
- `app` depends on `timescaledb` with `condition: service_healthy`. Healthchecks: `pg_isready` for the database, an HTTP check on a cheap `/api/health` route for the app (health returns no data).
- Pin image tags (`timescale/timescaledb:<exact-version>-pg<major>`), never `latest`. Record the pinned version in `docs/TECH-REFERENCE.md`.
- Volumes: a named volume for the database data directory. The Claude projects folder is a **bind mount, read-only** (`:ro`) at `/usage/claude`. Mount nothing else from the host. Never mount `~/.claude` as a whole (it holds credentials).
- Restart policy `unless-stopped` for both services. Resource limits for `app` (memory) so a runaway import cannot starve the host.
- Secrets come from `.env` via variable substitution. No credentials in the compose file or the image. `.env` is gitignored; `.env.example` has placeholders only.

## Dockerfile (app)

- Multi-stage: deps, build, runtime. Runtime image contains only `.next/standalone`, `.next/static`, `public`, and the migrations directory.
- Run as a non-root user. Read-only root filesystem where practical, with `tmpfs` for `/tmp`. Drop capabilities (`cap_drop: [ALL]`), `no-new-privileges: true`.
- Copy with an explicit `.dockerignore` (excludes `.env*`, `.git`, `node_modules`, `.claude`, `fixtures` with large data, local volumes).
- No build-time secrets, no `ARG` carrying credentials.
- `HEALTHCHECK` defined in the image or compose, not both.

## Scripts (`scripts/`)

- Cross-platform: Node scripts (`.mjs`, or `.ts` through `tsx` when they import from `src/`) over bash/PowerShell so Windows, macOS, and Linux behave the same. If a shell script is unavoidable, provide both.
- Scripts are idempotent and print what they will do before they do it. Anything that deletes or overwrites asks for confirmation unless `--yes` is passed; agents never pass `--yes` for destructive actions.
- `scripts/verify-ingestion.ts` starts its **own** disposable TimescaleDB container with a unique project name and removes only that container and its anonymous volume on exit. It never touches the dev stack.
- Exit codes are meaningful (0 ok, non-zero failure). Output is concise; failures say what to do next.
