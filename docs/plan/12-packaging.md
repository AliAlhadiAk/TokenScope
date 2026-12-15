# 12 Packaging

Skill: `security-review`, over the whole project this time.

## Goal

Someone with Docker and a clone gets a working dashboard with their own history from the README alone.

## Contracts

`docker-compose.yml` has the services `timescaledb` (from 02) and `app`. The app image listens on 8080 inside and is published as `127.0.0.1:${TOKENSCOPE_PORT:-5299}:8080`. Compose sets `TOKENSCOPE_PUBLISHED_LOOPBACK=true`, which satisfies the bind guard from 03. The details are in `.claude/rules/infrastructure.md`.

## Tasks

1. **Dockerfile:** deps, build, and runtime stages on a pinned Node image. The runtime stage has the standalone server, static files, and `db/migrations`, and runs as a non-root user.
2. **Compose:** read-only root filesystem with a `tmpfs` for `/tmp`, dropped capabilities, a memory limit, healthchecks, and the projects folder mounted `:ro`. The collector is on when that folder is configured.
3. **`.dockerignore`:** everything except what the build needs, `.env*` above all.
4. **`scripts/smoke-stack.mjs`:** starts the stack under its own project name, on random loopback ports, with a generated password, a fixture folder, and the database on `tmpfs`. It checks health, the collected totals, one MCP call, one OTLP post, and a foreign Host. Then it restarts the app, checks the totals again, and removes only what it started.
5. **README:** replace the plan with real setup, the Claude Code commands, how to back up the volume, and a screenshot made from demo data.
6. Run the `security-review` checklist over the whole repository, and record what was found.

## Tests

- The smoke script is the test. Run it in CI as well.
- The running container cannot write to the projects folder or the root filesystem, and is not root.
- `docker compose config` shows the loopback prefix on both ports.

## Done when

- `pnpm smoke:stack` passes from a clean clone.
- `pnpm stack:down` followed by `pnpm stack:up` keeps the data.
- The README steps were followed literally on a clean clone.

## Out of scope

Publishing images, hosting, TLS, a bundled gateway, and more than one replica.
