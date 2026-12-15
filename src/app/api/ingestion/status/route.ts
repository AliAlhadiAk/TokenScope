import { ok, route } from "@/server/api/respond";
import { getEnv } from "@/server/env";
import { readIngestionStatus } from "@/server/ingestion/collector/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const status = await readIngestionStatus(getEnv().LocalUsage__Enabled);
  return ok(status.context, status.data);
});
