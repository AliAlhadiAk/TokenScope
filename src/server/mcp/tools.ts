import "server-only";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type { Source } from "@/lib/contracts";
import { ApiError } from "@/server/api/errors";
import type { ErrorCode } from "@/server/api/errors";
import { getModelBreakdown, getUnpricedModels, MAX_MODEL_LIMIT } from "@/server/db/queries/models";
import { getSeries } from "@/server/db/queries/series";
import { getSummary } from "@/server/db/queries/summary";
import { QueryRangeError } from "@/server/db/queries/types";
import type { Report } from "@/server/db/queries/types";
import { log } from "@/server/log";

import { breakdownInput, dailyInput, MAX_ROWS, reportInput, spikesInput, toRange } from "./inputs";
import { findSpikes, getBusiestHours } from "./reports";

const STATEMENT_TIMEOUT_SQLSTATE = "57014";
const ESTIMATE_NOTE = "Costs are estimates covering priced requests only.";

type ToolRange = { source: Source; from: string; to: string };

function text(body: unknown, isError: boolean): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(body) }], ...(isError ? { isError: true } : {}) };
}

function failure(code: ErrorCode, message: string): CallToolResult {
  return text({ error: { code, message } }, true);
}

function toFailure(error: unknown): CallToolResult {
  if (error instanceof ApiError) return failure(error.code, error.message);
  if (error instanceof QueryRangeError) return failure("invalid_request", error.message);
  if ((error as { code?: unknown } | null)?.code === STATEMENT_TIMEOUT_SQLSTATE) {
    return failure("unavailable", "Report timed out");
  }
  log.error("mcp.tool_failed", {
    errorCode: "internal",
    reason: error instanceof Error ? error.constructor.name : "non-error",
  });
  return failure("internal", "Internal error");
}

/** Rows are cut to `MAX_ROWS`; `cut` marks a result already trimmed upstream. */
function success<T>(result: Report<T>, extra: { cut?: boolean; analysis?: unknown } = {}): CallToolResult {
  const rows = Array.isArray(result.data) ? (result.data as readonly unknown[]) : null;
  const overflow = rows !== null && rows.length > MAX_ROWS;
  const data = overflow && rows ? rows.slice(0, MAX_ROWS) : result.data;
  const body = {
    context: result.context,
    note: ESTIMATE_NOTE,
    rowLimit: MAX_ROWS,
    truncated: overflow || extra.cut === true,
    data,
  };
  return text(extra.analysis === undefined ? body : { ...body, analysis: extra.analysis }, false);
}

async function guarded(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (error) {
    return toFailure(error);
  }
}

/** Costliest model first; unpriced (null) last. Fetches up to the query cap so the cost order is exact. */
async function modelsByCost(input: ToolRange & { limit: number }): Promise<CallToolResult> {
  const all = await getModelBreakdown(toRange(input), MAX_MODEL_LIMIT);
  const sorted = [...all.data].sort(
    (a, b) => (b.costMicrodollars ?? -1) - (a.costMicrodollars ?? -1) || b.requests - a.requests,
  );
  const cut = sorted.length > input.limit || sorted.length >= MAX_MODEL_LIMIT;
  return success({ context: all.context, data: sorted.slice(0, input.limit) }, { cut });
}

function tokenMix(tokens: { input: number; output: number; cacheRead: number; cacheWrite: number }): unknown {
  const total = tokens.input + tokens.output + tokens.cacheRead + tokens.cacheWrite;
  const share = (value: number): number | null => (total > 0 ? Math.round((value / total) * 10_000) / 10_000 : null);
  return {
    totalTokens: total,
    tokens,
    shares: {
      input: share(tokens.input),
      output: share(tokens.output),
      cacheRead: share(tokens.cacheRead),
      cacheWrite: share(tokens.cacheWrite),
    },
  };
}

async function runReport(
  input: ToolRange & { report: "unpriced_models" | "token_mix" | "busiest_hours" },
): Promise<CallToolResult> {
  const range = toRange(input);
  if (input.report === "unpriced_models") {
    const result = await getUnpricedModels(range, MAX_ROWS);
    return success(result, { cut: result.data.length >= MAX_ROWS });
  }
  if (input.report === "busiest_hours") return success(await getBusiestHours(range));
  const summary = await getSummary(range);
  return success({ context: summary.context, data: tokenMix(summary.data.tokens) });
}

async function spikes(input: ToolRange & { bucket: "hour" | "day"; threshold: number }): Promise<CallToolResult> {
  const series = await getSeries(toRange(input), input.bucket === "hour" ? "1h" : "1d");
  const { spikes: found, ...analysis } = findSpikes(series.data, input.threshold);
  return success({ context: series.context, data: found }, { analysis });
}

/** Registers the four read-only tools. Descriptions say what is returned and that costs are estimates. */
export function registerTools(server: McpServer): void {
  const annotations = { readOnlyHint: true } as const;
  server.registerTool(
    "get_spend_breakdown",
    {
      description:
        "Returns request, token and estimated cost totals per model for one source and time range, costliest first. Costs are estimates.",
      inputSchema: breakdownInput,
      annotations,
    },
    (input) => guarded(() => modelsByCost(input)),
  );
  server.registerTool(
    "get_daily_spend",
    {
      description: "Returns totals per UTC day for one source and time range. Costs are estimates.",
      inputSchema: dailyInput,
      annotations,
    },
    (input) => guarded(async () => success(await getSeries(toRange(input), "1d"))),
  );
  server.registerTool(
    "find_spend_spikes",
    {
      description:
        "Returns hour or day buckets whose priced cost exceeds a multiple of the median bucket, for one source and time range. Costs are estimates.",
      inputSchema: spikesInput,
      annotations,
    },
    (input) => guarded(() => spikes(input)),
  );
  server.registerTool(
    "run_report",
    {
      description:
        "Returns one named report for one source and time range: unpriced_models, token_mix or busiest_hours. Costs are estimates.",
      inputSchema: reportInput,
      annotations,
    },
    (input) => guarded(() => runReport(input)),
  );
}
