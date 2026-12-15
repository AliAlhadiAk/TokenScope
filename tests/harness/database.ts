import { execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promisify } from "node:util";
import pg from "pg";

const run = promisify(execFile);

export const TEST_IMAGE = "timescale/timescaledb:2.32.3-pg17";
const READY_TIMEOUT_MS = 90_000;
const READY_POLL_MS = 500;

export type TestDatabase = { url: string; stop: () => Promise<void> };

async function docker(...args: string[]): Promise<string> {
  try {
    return (await run("docker", args)).stdout.trim();
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr ?? "";
    if (/daemon|connect|pipe|not found|ENOENT/i.test(`${stderr}${String(error)}`)) {
      throw new Error("Docker is not available. Start Docker Desktop (or the docker daemon) and run the tests again.");
    }
    throw new Error(`docker ${args[0]} failed: ${stderr.trim()}`);
  }
}

async function waitUntilReady(url: string): Promise<void> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const client = new pg.Client({ connectionString: url });
    try {
      await client.connect();
      await client.query("SELECT 1");
      return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, READY_POLL_MS));
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  throw new Error("Test database did not become ready in time");
}

/**
 * Starts a throwaway TimescaleDB container: loopback-only random port, data on tmpfs, removed on stop.
 * No volume exists, so nothing is left behind.
 */
export async function startTestDatabase(): Promise<TestDatabase> {
  const name = `tokenscope-test-${randomBytes(6).toString("hex")}`;
  const password = randomBytes(16).toString("hex");
  await docker(
    "run", "--rm", "-d", "--name", name,
    "-e", `POSTGRES_PASSWORD=${password}`,
    "-p", "127.0.0.1::5432",
    "--tmpfs", "/var/lib/postgresql/data:rw",
    TEST_IMAGE,
    "postgres", "-c", "timescaledb.telemetry_level=off", "-c", "fsync=off",
  );
  const stop = async (): Promise<void> => {
    await docker("stop", "-t", "1", name).catch(() => undefined);
  };
  try {
    const mapping = await docker("port", name, "5432/tcp");
    const port = /:(\d+)\s*$/m.exec(mapping)?.[1];
    if (!port) throw new Error("Could not read the test database port");
    const url = `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
    await waitUntilReady(url);
    return { url, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

/**
 * Creates an empty database on the shared container so each test file is isolated.
 * Databases are not dropped one by one: the container and its tmpfs go away when the run ends.
 */
export async function createTestDatabase(adminUrl: string): Promise<{ url: string }> {
  const name = `t_${randomBytes(6).toString("hex")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  const url = new URL(adminUrl);
  url.pathname = `/${name}`;
  return { url: url.toString() };
}
