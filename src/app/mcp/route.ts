import { handleMcpPost, methodNotAllowed } from "@/server/mcp/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handleMcpPost;
export const GET = methodNotAllowed;
export const DELETE = methodNotAllowed;
