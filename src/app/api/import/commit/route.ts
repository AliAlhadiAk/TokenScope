import { z } from "zod";

import { ApiError, ok, route } from "@/server/api/respond";
import { readBody } from "@/server/api/body";
import { commitPreview } from "@/server/ingestion/import/commit";
import { previewStore } from "@/server/ingestion/import/store";
import { requireSameOrigin } from "@/server/security/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_COMMIT_BODY_BYTES = 1024;

const commitSchema = z.strictObject({ previewId: z.uuid() });

export const POST = route(async (request) => {
  requireSameOrigin(request);
  const body = await readBody(request, { maxBytes: MAX_COMMIT_BODY_BYTES, contentType: "application/json" });
  let json: unknown;
  try {
    json = JSON.parse(new TextDecoder().decode(body));
  } catch {
    throw new ApiError("invalid_request", "Request body must be JSON");
  }
  const parsed = commitSchema.safeParse(json);
  if (!parsed.success) throw new ApiError("invalid_request", "previewId must be a preview id");
  const result = await commitPreview(previewStore(), parsed.data.previewId);
  return ok(result.context, result.data);
});
