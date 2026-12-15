import { ApiError, ok, route } from "@/server/api/respond";
import { parseSeriesQuery } from "@/server/db/queries/params";
import { getSeries } from "@/server/db/queries/series";
import { QueryRangeError } from "@/server/db/queries/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = route(async (request) => {
  const { range, bucket } = parseSeriesQuery(request);
  try {
    const report = await getSeries(range, bucket);
    return ok(report.context, report.data);
  } catch (error) {
    if (error instanceof QueryRangeError) throw new ApiError("invalid_request", error.message);
    throw error;
  }
});
