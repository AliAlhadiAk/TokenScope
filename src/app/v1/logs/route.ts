import { ApiError, route } from "@/server/api/respond";
import { readBody } from "@/server/api/body";
import { QUEUE_CAPACITY, enqueue } from "@/server/ingestion/live/queue";
import { toUsageRow } from "@/server/ingestion/to-usage-row";
import { parseOtlpLogs } from "@/server/ingestion/parsers/otlp";
import { log } from "@/server/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const MAX_LOGS_BODY_BYTES = 4 * 1024 * 1024;

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new ApiError("invalid_request", "Body is not valid JSON");
  }
}

/** OTLP/HTTP JSON ingest. Success is 200 with `{}`, which OTLP exporters require. */
export const POST = route(async (request) => {
  const encoding = request.headers.get("content-encoding")?.trim().toLowerCase();
  if (encoding && encoding !== "identity") {
    throw new ApiError("unsupported_media_type", "Compressed bodies are not accepted");
  }
  const bytes = await readBody(request, { maxBytes: MAX_LOGS_BODY_BYTES, contentType: "application/json" });
  const { records } = parseOtlpLogs(parseJson(bytes), new Date());
  if (records.length > QUEUE_CAPACITY) {
    throw new ApiError("payload_too_large", "Export has more events than the queue can ever hold; send smaller batches");
  }
  if (records.length > 0 && !enqueue(records.map((record) => toUsageRow(record, "live")))) {
    throw new ApiError("unavailable", "Ingest queue is full, retry later");
  }
  log.info("live.logs_received", { source: "live", count: records.length });
  return Response.json({}, { status: 200, headers: { "Cache-Control": "no-store" } });
});
