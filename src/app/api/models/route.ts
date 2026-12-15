import { ok, route } from "@/server/api/respond";
import { getModelBreakdown } from "@/server/db/queries/models";
import { parseModelsQuery } from "@/server/db/queries/params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const { range, limit } = parseModelsQuery(request);
  const report = await getModelBreakdown(range, limit);
  return ok(report.context, report.data);
});
