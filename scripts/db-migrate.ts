import { migrate } from "@/server/db/migrate";
import { closePool } from "@/server/db/pool";

function loadDotEnv(): void {
  try {
    process.loadEnvFile();
  } catch {
    // No .env file: the variables may come from the shell.
  }
}

function ensureDatabaseUrl(): void {
  if (process.env.DATABASE_URL) return;
  const { TOKENSCOPE_DB_USER, TOKENSCOPE_DB_PASSWORD, TOKENSCOPE_DB_NAME, TOKENSCOPE_DB_PORT } = process.env;
  if (!TOKENSCOPE_DB_USER || !TOKENSCOPE_DB_PASSWORD || !TOKENSCOPE_DB_NAME) return;
  const port = TOKENSCOPE_DB_PORT ?? "55432";
  process.env.DATABASE_URL = `postgresql://${encodeURIComponent(TOKENSCOPE_DB_USER)}:${encodeURIComponent(TOKENSCOPE_DB_PASSWORD)}@127.0.0.1:${port}/${encodeURIComponent(TOKENSCOPE_DB_NAME)}`;
}

async function main(): Promise<void> {
  loadDotEnv();
  ensureDatabaseUrl();
  try {
    const { applied } = await migrate();
    console.log(applied.length === 0 ? "Database is up to date." : `Applied: ${applied.join(", ")}`);
  } finally {
    await closePool();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "Migration failed");
  process.exitCode = 1;
});
