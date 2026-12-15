import "server-only";

import type { ReportContext } from "@/lib/contracts";
import { log } from "@/server/log";

import { ApiError, ERROR_STATUS } from "./errors";

export { ApiError, type ErrorCode } from "./errors";

const GENERIC_MESSAGE = "Internal error";
const RETRY_AFTER_SECONDS = "5";
const NO_STORE = { "Cache-Control": "no-store" } as const;

function errorResponse(error: ApiError): Response {
  const status = ERROR_STATUS[error.code];
  const headers: Record<string, string> = { ...NO_STORE };
  if (status === 429 || status === 503) headers["Retry-After"] = RETRY_AFTER_SECONDS;
  return Response.json({ error: { code: error.code, message: error.message } }, { status, headers });
}

/**
 * Wraps a route handler so every failure becomes a stable error envelope.
 * Anything that is not an `ApiError` becomes a generic 500; only its class name is logged.
 */
export function route(handler: (request: Request) => Promise<Response>): (request: Request) => Promise<Response> {
  return async (request) => {
    try {
      return await handler(request);
    } catch (error) {
      if (error instanceof ApiError) return errorResponse(error);
      const reason = error instanceof Error ? error.constructor.name : "non-error";
      log.error("route.unhandled", { errorCode: "internal", reason });
      return errorResponse(new ApiError("internal", GENERIC_MESSAGE));
    }
  };
}

/** A data response: rows always travel with their context. */
export function ok<T>(context: ReportContext, data: T): Response {
  return Response.json({ context, data }, { status: 200, headers: NO_STORE });
}
