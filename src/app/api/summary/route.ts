import { ok, route } from "@/server/api/respond";
import { parseSummaryQuery } from "@/server/db/queries/params";
import { getSummary } from "@/server/db/queries/summary";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const report = await getSummary(parseSummaryQuery(request));
  return ok(report.context, report.data);
});
