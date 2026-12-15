import "server-only";

import { ApiError } from "./errors";

function mediaType(value: string | null): string {
  return (value ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

function tooLarge(): ApiError {
  return new ApiError("payload_too_large", "Request body is too large");
}

/**
 * Reads a request body, counting bytes as they stream.
 * @param options.maxBytes Hard cap; the declared Content-Length is not trusted.
 * @param options.contentType Required media type, parameters ignored.
 * @throws ApiError `unsupported_media_type` or `payload_too_large`.
 */
export async function readBody(
  request: Request,
  options: { maxBytes: number; contentType: string },
): Promise<Uint8Array> {
  if (mediaType(request.headers.get("content-type")) !== options.contentType.toLowerCase()) {
    throw new ApiError("unsupported_media_type", "Unsupported content type");
  }
  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > options.maxBytes) throw tooLarge();
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > options.maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
