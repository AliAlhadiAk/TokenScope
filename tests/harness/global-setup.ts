import { startTestDatabase } from "./database";

export const ADMIN_URL_VARIABLE = "TOKENSCOPE_TEST_ADMIN_URL";

export default async function setup(): Promise<() => Promise<void>> {
  const database = await startTestDatabase();
  process.env[ADMIN_URL_VARIABLE] = database.url;
  return database.stop;
}
