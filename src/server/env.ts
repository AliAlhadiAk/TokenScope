import "server-only";
import { z } from "zod";

const DEFAULT_HOSTNAME = "127.0.0.1";
const DEFAULT_PORT = 5299;
const DEFAULT_ALLOWED_HOSTS = "localhost,127.0.0.1,[::1]";
const DEFAULT_CLAUDE_PATH = "/usage/claude";
const DEFAULT_PUBLISHED_PORT = 5299;
const MAX_PORT = 65535;

const flag = z
  .enum(["true", "false"])
  .default("false")
  .transform((value) => value === "true");

const allowedHosts = z
  .string()
  .default(DEFAULT_ALLOWED_HOSTS)
  .transform((value) => value.split(",").map((host) => host.trim()).filter((host) => host !== ""));

const networkSchema = z.object({
  HOSTNAME: z.string().min(1).optional(),
  TOKENSCOPE_PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_PUBLISHED_PORT),
  TOKENSCOPE_ALLOWED_HOSTS: allowedHosts,
  TOKENSCOPE_GATEWAY: flag,
  TOKENSCOPE_PUBLISHED_LOOPBACK: flag,
});

export type NetworkEnv = z.infer<typeof networkSchema>;

const envSchema = z.object({
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\/\S+$/),
  LocalUsage__Enabled: flag,
  LocalUsage__ClaudePath: z.string().min(1).default(DEFAULT_CLAUDE_PATH),
  HOSTNAME: z.string().min(1).default(DEFAULT_HOSTNAME),
  PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_PORT),
  TOKENSCOPE_PORT: z.coerce.number().int().min(1).max(MAX_PORT).default(DEFAULT_PUBLISHED_PORT),
  TOKENSCOPE_ALLOWED_HOSTS: allowedHosts,
  TOKENSCOPE_GATEWAY: flag,
  TOKENSCOPE_PUBLISHED_LOOPBACK: flag,
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Variable names only: a value can be a connection string or a path. */
function describeFailure(error: z.ZodError): string {
  const names = [...new Set(error.issues.map((issue) => issue.path.join(".") || "(root)"))];
  return `Invalid environment: ${names.join(", ")}`;
}

/**
 * Parses the process environment once and caches the result.
 * @param source Environment to read; tests pass their own.
 * @returns The validated configuration.
 * @throws Error naming the offending variables, never their values.
 */
export function getEnv(source: Readonly<Record<string, string | undefined>> = process.env): Env {
  if (source === process.env && cached) return cached;
  const result = envSchema.safeParse(source);
  if (!result.success) throw new Error(describeFailure(result.error));
  if (source === process.env) cached = result.data;
  return result.data;
}

/**
 * The network fields only, so the proxy and the bind guard do not depend on DATABASE_URL.
 * `HOSTNAME` has no default here: undefined means the server binds every interface.
 * @throws Error naming the offending variables, never their values.
 */
export function getNetworkEnv(source: Readonly<Record<string, string | undefined>> = process.env): NetworkEnv {
  const result = networkSchema.safeParse(source);
  if (!result.success) throw new Error(describeFailure(result.error));
  return result.data;
}
