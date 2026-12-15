import { z } from "zod";

// Mirrors src/server/ingestion/import/limits.ts; client code cannot import server modules. The server enforces the real limit.
const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
const IMPORT_CONTENT_TYPE = "application/x-ndjson";

const previewSchema = z.object({
  data: z.object({
    previewId: z.string(),
    expiresAt: z.string(),
    records: z.number(),
    requests: z.number(),
    from: z.string(),
    to: z.string(),
    models: z.array(z.object({ model: z.string().nullable(), requests: z.number() })),
    pricedCount: z.number(),
    unpricedCount: z.number(),
    groupedSnapshots: z.number(),
    skipped: z.record(z.string(), z.number()),
  }),
});

const committedSchema = z.object({
  context: z.object({ from: z.string(), to: z.string() }),
  data: z.object({ inserted: z.number(), alreadyKnown: z.number() }),
});

const errorSchema = z.object({ error: z.object({ message: z.string() }) });

export type Preview = z.infer<typeof previewSchema>["data"];
export type Committed = z.infer<typeof committedSchema>["data"];
export type Outcome<T> = { ok: true; value: T } | { ok: false; message: string; retryable: boolean };

const TOO_BIG = "This file is over 10 MB. The collector can read larger sessions.";
const UNREACHABLE = "Could not reach TokenScope. Check that it is running, then try again.";
const UNEXPECTED = "TokenScope sent an unexpected answer. Try again.";

async function send<T>(url: string, init: RequestInit, schema: z.ZodType<T>): Promise<Outcome<T>> {
  let response: Response;
  try {
    response = await fetch(url, { ...init, cache: "no-store" });
  } catch {
    return { ok: false, message: UNREACHABLE, retryable: true };
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = errorSchema.safeParse(body);
    return { ok: false, message: error.success ? error.data.error.message : UNEXPECTED, retryable: response.status === 503 };
  }
  const parsed = schema.safeParse(body);
  return parsed.success ? { ok: true, value: parsed.data } : { ok: false, message: UNEXPECTED, retryable: false };
}

export async function uploadPreview(file: File): Promise<Outcome<Preview>> {
  if (file.size > MAX_IMPORT_BYTES) return { ok: false, message: TOO_BIG, retryable: false };
  const result = await send("/api/import/preview", { method: "POST", headers: { "Content-Type": IMPORT_CONTENT_TYPE }, body: file }, previewSchema);
  return result.ok ? { ok: true, value: result.value.data } : result;
}

export async function commitImport(previewId: string): Promise<Outcome<Committed>> {
  const init = { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ previewId }) };
  const result = await send("/api/import/commit", init, committedSchema);
  return result.ok ? { ok: true, value: result.value.data } : result;
}
