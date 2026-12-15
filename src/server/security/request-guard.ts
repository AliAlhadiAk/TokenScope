import "server-only";

import { ApiError } from "@/server/api/errors";

export type RequestCheck = "ok" | "bad-host" | "bad-origin";

/**
 * Checks Host (with port) and, when present, Origin against the allowlist.
 * A missing Origin passes: Claude Code sends none. `Origin: null` does not.
 * @param allowedHosts Lowercase `host:port` entries.
 */
export function checkRequest(request: Request, allowedHosts: readonly string[]): RequestCheck {
  const host = request.headers.get("host")?.toLowerCase();
  if (!host || !allowedHosts.includes(host)) return "bad-host";
  const origin = request.headers.get("origin");
  if (origin === null) return "ok";
  try {
    return allowedHosts.includes(new URL(origin).host.toLowerCase()) ? "ok" : "bad-origin";
  } catch {
    return "bad-origin";
  }
}

/**
 * For state-changing browser routes: Origin must be present and match the Host it was sent to.
 * @throws ApiError `forbidden`.
 */
export function requireSameOrigin(request: Request): void {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host")?.toLowerCase();
  if (origin === null || !host) throw new ApiError("forbidden", "Origin not allowed");
  try {
    if (new URL(origin).host.toLowerCase() === host) return;
  } catch {
    // A malformed Origin falls through to the rejection below.
  }
  throw new ApiError("forbidden", "Origin not allowed");
}

const HAS_PORT = /:\d+$/;

/**
 * Builds the Host allowlist. The port is the one clients see (the published port), not the
 * in-container `PORT`. An entry that carries its own port keeps it.
 */
export function buildAllowlist(hosts: readonly string[], publishedPort: number): string[] {
  return hosts.map((host) => {
    const lower = host.toLowerCase();
    return HAS_PORT.test(lower) ? lower : `${lower}:${publishedPort}`;
  });
}
