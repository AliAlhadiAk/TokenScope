import "server-only";

import { getEnv, getNetworkEnv } from "@/server/env";
import { log } from "@/server/log";

import { exitUnlessBindAllowed } from "./bind-guard";

/**
 * Validates the whole environment, then the bind address. Either failure ends the process,
 * because Next keeps serving when `register()` throws. Messages name variables, never values.
 * Only production is guarded: `next dev` passes its own -H and may see an unrelated HOSTNAME.
 */
export function enforceStartup(source: Readonly<Record<string, string | undefined>>, production: boolean): void {
  let network;
  try {
    getEnv(source);
    network = getNetworkEnv(source);
  } catch (error) {
    log.error("startup.env_invalid", { errorCode: "env_invalid" });
    process.stderr.write(`${error instanceof Error ? error.message : "Invalid environment"}\n`);
    process.exit(1);
  }
  if (!production) return;
  exitUnlessBindAllowed({
    hostname: network.HOSTNAME,
    publishedLoopback: network.TOKENSCOPE_PUBLISHED_LOOPBACK,
    gateway: network.TOKENSCOPE_GATEWAY,
  });
}
