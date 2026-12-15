---
paths:
  - "src/app/**"
  - "src/instrumentation.ts"
  - "instrumentation.ts"
  - "next.config.*"
  - "src/middleware.ts"
  - "src/proxy.ts"
---

# Next.js rules (App Router)

Pin the Next.js version in `package.json`; read the matching upstream docs for that exact version before using an API you are not sure of. Do not rely on memory for caching or runtime semantics, they changed across majors.

## Server vs client

- Server Components by default. Add `"use client"` only for state, effects, event handlers, or browser APIs, and keep client islands small.
- Pass data from server to client through props. Serialize only what the UI needs; never pass a database row wholesale.
- Server-only modules (`src/server/**`) start with `import 'server-only'` so a client import fails the build.
- Loading and error states: `loading.tsx` / Suspense boundaries per independent panel, `error.tsx` per route group. Empty states are explicit ("no data for this source and range").

## Route handlers

- Every handler that touches the database or the file system exports:
  ```ts
  export const runtime = 'nodejs';
  export const dynamic = 'force-dynamic';
  ```
  Never run these on the Edge runtime: `pg`, `fs`, and `COPY` streams need Node.
- Route handlers are request/response only. No long-running loops, no watchers, no timers started in a handler.
- Read the request body as a stream with a byte cap (`MAX_*` constant) before parsing. Reject over-limit bodies with `413` without buffering them.
- Return `Response.json(body, { status })` with a stable shape (see `api-routes.md`). Set `Cache-Control: no-store` on data endpoints.

## Background workers

- The collector and the live-queue drain start from `instrumentation.ts` `register()` **(proposed, see DECISIONS P2)**:
  ```ts
  export async function register() {
    if (process.env.NEXT_RUNTIME !== 'nodejs') return;
    const { startWorkers } = await import('@/server/workers');
    startWorkers();
  }
  ```
- `startWorkers` is idempotent (guard with a module-level flag; dev hot reload and multiple imports must not start two collectors).
- Workers keep in-memory state (queue, offsets cache). Run **one replica**. Never scale the `app` service above 1 without redesigning this.
- Shut down cleanly on `SIGTERM`: stop accepting, drain the queue within a bounded time, close the pool.

## Config and build

- `next.config`: `output: 'standalone'`, `poweredByHeader: false`, `serverExternalPackages` for native or driver packages that must not be bundled.
- Security headers (CSP without third-party origins, `X-Content-Type-Options`, `Referrer-Policy: no-referrer`, `frame-ancestors 'none'`) are set centrally, not per route.
- `NEXT_PUBLIC_*` variables are inlined into the browser bundle. Nothing secret, no connection string, no file path ever goes there.
- Standalone image copies `.next/standalone`, `.next/static`, and `public`. Anything not copied does not exist in the container; test the built image, not just `next dev`.
- `next dev` is for development only. Do not use it to verify ingestion, caching, or `instrumentation` behavior; use a production build.

## Middleware / proxy

- Host and Origin allowlisting runs for **every** route, including `/v1/logs` and `/mcp` and static files that return data. The check function lives in `src/server/security/`; middleware only calls it.
- Middleware must not read request bodies and must not touch the database.
