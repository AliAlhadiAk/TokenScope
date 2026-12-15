import { NextResponse, type NextRequest } from "next/server";

import { ERROR_STATUS } from "@/server/api/errors";
import { getNetworkEnv } from "@/server/env";
import { buildAllowlist, checkRequest } from "@/server/security/request-guard";

export function proxy(request: NextRequest): NextResponse {
  const env = getNetworkEnv();
  const result = checkRequest(request, buildAllowlist(env.TOKENSCOPE_ALLOWED_HOSTS, env.TOKENSCOPE_PORT));
  if (result === "ok") return NextResponse.next();
  const message = result === "bad-host" ? "Host not allowed" : "Origin not allowed";
  return NextResponse.json({ error: { code: "forbidden", message } }, { status: ERROR_STATUS.forbidden });
}
