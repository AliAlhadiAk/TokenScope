import "server-only";

import { log } from "@/server/log";

const LOOPBACK_HOSTS: readonly string[] = ["127.0.0.1", "localhost", "::1", "[::1]"];

/**
 * Refuses to start on a non-loopback bind without a published-loopback or gateway signal.
 * An unset hostname means all interfaces for the standalone server, so it is refused too.
 * @throws Error with a message naming the signals; it never prints the address.
 */
export function assertBindAllowed(input: {
  hostname: string | undefined;
  publishedLoopback: boolean;
  gateway: boolean;
}): void {
  if (input.hostname !== undefined && LOOPBACK_HOSTS.includes(input.hostname.toLowerCase())) return;
  if (input.publishedLoopback || input.gateway) return;
  throw new Error(
    "Refusing to start: HOSTNAME is not loopback. Bind 127.0.0.1, or set TOKENSCOPE_PUBLISHED_LOOPBACK=true " +
      "(Docker port published on 127.0.0.1) or TOKENSCOPE_GATEWAY=true (authenticated gateway).",
  );
}

/**
 * Startup wrapper: Next keeps listening when `register()` throws, so a refusal must end the process.
 * Logs the refusal as a stable code, then exits with status 1.
 */
export function exitUnlessBindAllowed(input: Parameters<typeof assertBindAllowed>[0]): void {
  try {
    assertBindAllowed(input);
  } catch (error) {
    log.error("startup.bind_refused", { errorCode: "bind_refused" });
    process.stderr.write(`${error instanceof Error ? error.message : "Refusing to start"}\n`);
    process.exit(1);
  }
}
