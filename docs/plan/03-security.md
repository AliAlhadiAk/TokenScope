# 03 Security

Skill: `security-review`.

## Goal

Every route rejects foreign hosts and origins before its handler runs, the server refuses to start exposed, and route authors get one way to read bodies and return errors.

## Contracts

```ts
// src/server/security/request-guard.ts
export function checkRequest(request: Request, allowedHosts: readonly string[]): "ok" | "bad-host" | "bad-origin";
export function requireSameOrigin(request: Request): void;   // state-changing browser routes

// src/server/security/bind-guard.ts
export function assertBindAllowed(input: { hostname: string | undefined; publishedLoopback: boolean; gateway: boolean }): void;

// src/server/api/body.ts
export function readBody(request: Request, options: { maxBytes: number; contentType: string }): Promise<Uint8Array>;

// src/server/api/respond.ts
export class ApiError extends Error { constructor(code: ErrorCode, message: string) }
export function route(handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response>;
export function ok<T>(context: ReportContext, data: T): Response;

// src/server/api/schemas.ts
export const rangeSchema;   // from < to, UTC, at most MAX_RANGE_DAYS = 400
export const limitSchema;
```

`ErrorCode` maps to a status in one table, following `.claude/rules/api-routes.md`. `route` turns anything that is not an `ApiError` into a 500 with a generic message, and logs only the error class.

## Tasks

1. `src/proxy.ts` calls `checkRequest` for every path, static files included. Next.js 16 uses `proxy.ts` in place of `middleware.ts` **[verify]**. It never reads a body.
2. `checkRequest` compares `Host` with its port against the allowlist. An absent `Origin` passes, because Claude Code sends none. A present one must match an allowed host, and `Origin: null` is rejected.
3. `readBody` counts bytes as they stream and stops at the cap, whatever `Content-Length` claims.
4. `src/instrumentation.ts` validates the env and calls `assertBindAllowed` on the Node runtime. The guard covers the standalone server, where `HOSTNAME` sets the bind address; `pnpm dev` and `pnpm start` pass a literal `-H 127.0.0.1`. An unset `HOSTNAME` means all interfaces there, so it is refused too. Find a reliable way to detect the standalone server **[verify]**; if there is none, refuse every non-loopback `HOSTNAME`.
5. In `next.config.ts`: `poweredByHeader: false`, `serverExternalPackages` for `pg`, and the security headers from `.claude/rules/nextjs.md`. The CSP allows no other host. If inline styles or scripts need an exception, record it in `SECURITY.md`.
6. `GET /api/health` returns `{ "status": "ok" }` and nothing else.

## Tests

- `checkRequest`: each allowed host, a wrong port, a foreign host, a missing `Host`, a foreign `Origin`, `Origin: null`, IPv6 loopback.
- `assertBindAllowed`: loopback, `0.0.0.0` with and without each signal, `::`, a LAN address, unset.
- `readBody`: at the cap, one byte over, a false `Content-Length`, a wrong content type.
- `route`: an error that contains a connection string does not reach the response or the log.

## Done when

- With the built server running, `curl -H "Host: evil.test"` gets 403 for `/`, `/api/health`, and a static file.
- The standalone server exits with a clear message when `HOSTNAME=0.0.0.0` is set without a signal.

## Out of scope

Authentication, rate limiting, and the data routes.

## Changes after review (decided on main)

- Step 03 also owns `src/server/env.ts` (and its test), `SECURITY.md`, `docs/ENVIRONMENT.md` and `.env.example`.
- **Published port.** The Host allowlist must use the port a client sees, not the in-container `PORT` (`8080`). Read `TOKENSCOPE_PORT` (the published host port, default `5299`) in `env.ts` and build the default allowlist from it. Entries in `TOKENSCOPE_ALLOWED_HOSTS` may carry their own port. Test an allowlist port that differs from `PORT`.
- **Unset `HOSTNAME`.** `env.ts` exposes whether `HOSTNAME` was set (raw value, no default). `instrumentation.ts` passes `undefined` to `assertBindAllowed` when it was unset, which is refused. Keep the `NODE_ENV === "production"` gate and record it in the docs.
- **Bad environment stops the process.** If `getEnv()` throws in `register()`, log the variable names (never values) and exit 1, like `exitUnlessBindAllowed`.
- **Proxy independent of the database.** `proxy.ts` must not need `DATABASE_URL`: parse only the host and port fields with their own schema.
- **Docs.** Record `'unsafe-inline'` (and that a nonce CSP could replace it), the bind guard as built (no longer "proposed"), the production gate, and the `process.exit` wrapper in `SECURITY.md` and `docs/ENVIRONMENT.md`.
- **Tests.** `proxy()` returns the 403 envelope for a bad Host and passes a good one; `exitUnlessBindAllowed`; `/api/health` rejects a bad Host, a bad Origin and an oversized body.
