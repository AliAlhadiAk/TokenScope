---
paths:
  - "src/server/security/**"
  - "src/app/**/route.ts"
  - "src/app/api/**"
  - "src/middleware.ts"
  - "docker-compose*.yml"
  - "compose*.yml"
  - "Dockerfile"
  - "next.config.*"
---

# Network and request-security rules

- There is no authentication. Do not add a login, session, or "remember me" without an explicit decision recorded in `docs/DECISIONS.md`. The model is loopback or an authenticated gateway.
- Bind `127.0.0.1`. Docker ports are published as `127.0.0.1:HOST:CONTAINER`. Never `0.0.0.0`, never an unprefixed `-p 5299:8080`. A hook blocks these in config and commands.
- Bind address on the host (dev) is `127.0.0.1`. **Inside the container** the app binds `0.0.0.0` so the port mapping works; the loopback boundary there is the compose publish prefix. Mark that single container-side line `in-container-bind` (the hook allows only that).
- Bind guard (proposed, pending Q10): startup fails if the bind address is non-loopback and neither a gateway setting (`TOKENSCOPE_GATEWAY`) nor the compose signal (`TOKENSCOPE_PUBLISHED_LOOPBACK`) is present. If implemented, it needs tests for loopback, `0.0.0.0` with and without each signal, `::`, a LAN address, and a configured gateway.
- Every route validates `Host` against an allowlist (DNS-rebinding defense). Requests that carry `Origin` must match the allowlist. State-changing routes need a same-origin `Origin` and an expected content type.
- No wildcard CORS. No `Access-Control-Allow-Origin: *`.
- `/v1/logs` is called by a local non-browser client: allow a missing `Origin`, still check `Host`, cap body size, cap queue depth.
- Uploads: enforce size and record limits before parsing; stream, do not buffer unbounded input.
- Errors never include SQL, stack traces, file paths, or connection strings.
- Container: non-root user, read-only mount for the Claude projects folder, no Claude config or credential files mounted.
- Every new route gets tests for a rejected Host, a rejected Origin, and an oversized body. Review it with the `security-review` skill.
