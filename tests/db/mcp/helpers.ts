import { POST } from "@/app/mcp/route";

export const BASE = "http://127.0.0.1:5299/mcp";
export const MCP_HEADERS = { "content-type": "application/json", accept: "application/json, text/event-stream" };

type Row = { model: string; requests: number; costMicrodollars: number | null; bucket: string };

export type ToolJson = {
  context: { source: string; from: string; to: string; pricedCount: number; unpricedCount: number; estimate: boolean };
  truncated: boolean;
  data: Row[] & { totalTokens: number };
  analysis: { medianCostMicrodollars: number | null; nonemptyBuckets: number; reason: string | null };
  error?: { code: string; message: string };
};

export function rpc(method: string, params: Record<string, unknown> = {}, id = 1): Promise<Response> {
  return POST(
    new Request(BASE, {
      method: "POST",
      headers: MCP_HEADERS,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
    }),
  );
}

/** A tool call; a JSON-RPC level error (such as input validation) comes back as `isError` with its message in `raw`. */
export async function callTool(
  name: string,
  args: Record<string, unknown>,
): Promise<{ isError: boolean; json: ToolJson | null; raw: string }> {
  const response = await rpc("tools/call", { name, arguments: args });
  const body = (await response.json()) as {
    result?: { isError?: boolean; content: { text: string }[] };
    error?: { message: string };
  };
  if (body.error) return { isError: true, json: null, raw: body.error.message };
  const raw = body.result?.content[0]?.text ?? "";
  const parsed = raw.startsWith("{") ? (JSON.parse(raw) as ToolJson) : null;
  return { isError: body.result?.isError === true, json: parsed, raw };
}
