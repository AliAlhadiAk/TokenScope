export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const production = process.env.NODE_ENV === "production";
  const { enforceStartup } = await import("@/server/security/startup");
  enforceStartup(process.env, production);
  const { migrateThenStartWorkers } = await import("@/server/workers");
  await migrateThenStartWorkers(production);
}
