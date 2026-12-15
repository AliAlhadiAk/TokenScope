import "server-only";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";

import { readBody } from "@/server/api/body";
import { ApiError, route } from "@/server/api/respond";

import { createMcpServer } from "./server";

export const MAX_MCP_BODY_BYTES = 256 * 1024;

const METHOD_NOT_ALLOWED = { error: { code: "invalid_request", message: "Method not allowed" } } as const;

/** GET and DELETE only matter to session-based servers; this one has none. */
export function methodNotAllowed(): Response {
  return Response.json(METHOD_NOT_ALLOWED, { status: 405, headers: { Allow: "POST", "Cache-Control": "no-store" } });
}

/**
 * Serves one stateless MCP POST. The body is capped and parsed here so the transport never reads an unbounded stream.
 * @throws ApiError `payload_too_large`, `unsupported_media_type` or `invalid_request` (via `route`).
 */
export const handleMcpPost = route(async (request) => {
  const bytes = await readBody(request, { maxBytes: MAX_MCP_BODY_BYTES, contentType: "application/json" });
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new ApiError("invalid_request", "Body is not valid JSON");
  }
  const server = createMcpServer();
  const transport = new WebStandardStreamableHTTPServerTransport({ enableJsonResponse: true });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request, { parsedBody });
  } finally {
    await server.close();
  }
});
