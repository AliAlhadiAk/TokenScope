import { ok, route } from "@/server/api/respond";
import { previewContext } from "@/server/ingestion/import/commit";
import { readUpload } from "@/server/ingestion/import/read-upload";
import { previewStore } from "@/server/ingestion/import/store";
import { requireSameOrigin } from "@/server/security/request-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = route(async (request) => {
  requireSameOrigin(request);
  // The file name is never read: only the body counts.
  const { rows, summary } = await readUpload(request, new Date());
  const preview = previewStore().add(crypto.randomUUID(), rows, summary);
  return ok(previewContext(summary), {
    previewId: preview.id,
    expiresAt: new Date(preview.expiresAt).toISOString(),
    ...summary,
  });
});
