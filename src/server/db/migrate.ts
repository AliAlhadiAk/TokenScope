import "server-only";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Pool, PoolClient } from "pg";

import { getPool } from "@/server/db/pool";

const MIGRATIONS_DIR = join(process.cwd(), "db", "migrations");
const MIGRATION_LOCK_KEY = 7_262_001;
const NO_TRANSACTION_MARKER = "-- no-transaction";
const STATEMENT_SEPARATOR = /^-- statement[ \t]*$/m;

export type MigrateOptions = {
  /** Pool for the target database. Defaults to the shared pool. */
  pool?: Pool;
  /** Directory of ordered `.sql` files. Defaults to `db/migrations`. */
  directory?: string;
};

type MigrationFile = { name: string; sql: string; checksum: string };

function normalize(sql: string): string {
  return sql.replace(/\r\n/g, "\n");
}

async function loadFiles(directory: string): Promise<MigrationFile[]> {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort();
  return Promise.all(
    names.map(async (name) => {
      const sql = normalize(await readFile(join(directory, name), "utf8"));
      return { name, sql, checksum: createHash("sha256").update(sql).digest("hex") };
    }),
  );
}

function splitStatements(sql: string): string[] {
  const [, ...parts] = sql.split(STATEMENT_SEPARATOR);
  return parts.map((part) => part.trim()).filter((part) => part !== "");
}

async function record(client: PoolClient, file: MigrationFile): Promise<void> {
  await client.query("INSERT INTO schema_migrations (name, checksum) VALUES ($1, $2)", [
    file.name,
    file.checksum,
  ]);
}

async function applyFile(client: PoolClient, file: MigrationFile): Promise<void> {
  if (file.sql.startsWith(NO_TRANSACTION_MARKER)) {
    for (const statement of splitStatements(file.sql)) await client.query(statement);
    await record(client, file);
    return;
  }
  try {
    await client.query("BEGIN");
    await client.query(file.sql);
    await record(client, file);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  }
}

/**
 * Applies pending migrations in name order under an advisory lock, so concurrent starts do not race.
 * @returns The names applied by this call.
 * @throws Error when an already applied file has a different checksum, or a statement fails.
 */
export async function migrate(options: MigrateOptions = {}): Promise<{ applied: string[] }> {
  const files = await loadFiles(options.directory ?? MIGRATIONS_DIR);
  const client = await (options.pool ?? getPool()).connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [MIGRATION_LOCK_KEY]);
    await client.query(
      `CREATE TABLE IF NOT EXISTS schema_migrations (
         name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())`,
    );
    const done = await client.query<{ name: string; checksum: string }>(
      "SELECT name, checksum FROM schema_migrations",
    );
    const known = new Map(done.rows.map((row) => [row.name, row.checksum]));
    for (const file of files) {
      const checksum = known.get(file.name);
      if (checksum === undefined) {
        await applyFile(client, file);
        applied.push(file.name);
      } else if (checksum !== file.checksum) {
        throw new Error(`Migration ${file.name} changed after it was applied`);
      }
    }
    return { applied };
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [MIGRATION_LOCK_KEY]).catch(() => undefined);
    client.release();
  }
}
