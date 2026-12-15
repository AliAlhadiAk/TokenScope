import type { Pool } from "pg";

import { createPool } from "@/server/db/pool";

import { createTestDatabase } from "./database";

function adminUrl(): string {
  const url = process.env.TOKENSCOPE_TEST_ADMIN_URL;
  if (!url) throw new Error("Run these tests with pnpm test:db so the test database is started");
  return url;
}

/** One fresh database per test file. Callers `await close()` in `afterAll`. */
export async function openTestDatabase(): Promise<{ url: string; pool: Pool; close: () => Promise<void> }> {
  const database = await createTestDatabase(adminUrl());
  const pool = createPool(database.url);
  return { url: database.url, pool, close: () => pool.end() };
}
