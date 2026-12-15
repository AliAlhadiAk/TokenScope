import { cp, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { Pool } from "pg";

import { migrate } from "@/server/db/migrate";

import { openTestDatabase } from "@/../tests/harness/test-pool";

const MIGRATION_COUNT = 3;

async function copyMigrations(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), "tokenscope-migrations-"));
  await cp(join(process.cwd(), "db", "migrations"), directory, { recursive: true });
  return directory;
}

describe("migrate", () => {
  const databases: Array<() => Promise<void>> = [];
  afterAll(async () => {
    for (const close of databases) await close();
  });

  async function fresh(): Promise<Pool> {
    const database = await openTestDatabase();
    databases.push(database.close);
    return database.pool;
  }

  it("applies nothing the second time", async () => {
    const pool = await fresh();

    const first = await migrate({ pool });
    const second = await migrate({ pool });

    expect(first.applied).toHaveLength(MIGRATION_COUNT);
    expect(second.applied).toEqual([]);
  });

  it("lets two concurrent runs both succeed and apply each file once", async () => {
    const pool = await fresh();

    const [a, b] = await Promise.all([migrate({ pool }), migrate({ pool })]);

    expect([...a.applied, ...b.applied].sort()).toHaveLength(MIGRATION_COUNT);
    const rows = await pool.query("SELECT count(*)::int AS n FROM schema_migrations");
    expect(rows.rows[0]).toEqual({ n: MIGRATION_COUNT });
  });

  it("refuses an applied migration that was edited", async () => {
    const pool = await fresh();
    const directory = await copyMigrations();
    await migrate({ pool, directory });
    const file = join(directory, "0001_schema.sql");

    await writeFile(file, `${await readFile(file, "utf8")}\n-- edited\n`);

    await expect(migrate({ pool, directory })).rejects.toThrow(/0001_schema\.sql changed/);
  });

  it("ignores line-ending differences when comparing checksums", async () => {
    const pool = await fresh();
    const directory = await copyMigrations();
    await migrate({ pool, directory });
    const file = join(directory, "0003_reader_role.sql");

    await writeFile(file, (await readFile(file, "utf8")).replace(/\n/g, "\r\n"));

    await expect(migrate({ pool, directory })).resolves.toEqual({ applied: [] });
  });

  it("completes a no-transaction file that failed halfway on the next run", async () => {
    const pool = await fresh();
    const directory = await copyMigrations();
    const file = join(directory, "0004_partial.sql");
    const part = (second: string): string =>
      `-- no-transaction\n-- statement\nCREATE TABLE IF NOT EXISTS partial_one (id int);\n-- statement\n${second}\n`;
    await writeFile(file, part("SELECT * FROM table_that_does_not_exist;"));

    await expect(migrate({ pool, directory })).rejects.toThrow();
    await writeFile(file, part("CREATE TABLE IF NOT EXISTS partial_two (id int);"));
    const result = await migrate({ pool, directory });

    expect(result.applied).toEqual(["0004_partial.sql"]);
    const tables = await pool.query("SELECT to_regclass('partial_two') AS t");
    expect(tables.rows[0]).toEqual({ t: "partial_two" });
  });
});
