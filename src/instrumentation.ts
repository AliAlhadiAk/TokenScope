export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { getEnv } = await import("@/server/env");
  const env = getEnv();
  // `next dev` passes a literal -H 127.0.0.1 and may see an unrelated HOSTNAME, so only production is guarded.
  if (process.env.NODE_ENV !== "production") return;
  const { exitUnlessBindAllowed } = await import("@/server/security/bind-guard");
  exitUnlessBindAllowed({
    hostname: env.HOSTNAME,
    publishedLoopback: env.TOKENSCOPE_PUBLISHED_LOOPBACK,
    gateway: env.TOKENSCOPE_GATEWAY,
  });
}
