export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { enforceStartup } = await import("@/server/security/startup");
  enforceStartup(process.env, process.env.NODE_ENV === "production");
}
