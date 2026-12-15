import { NextResponse, type NextRequest } from "next/server";

import { ERROR_STATUS } from "@/server/api/errors";
import { getEnv } from "@/server/env";
import { checkRequest } from "@/server/security/request-guard";

function allowlist(): string[] {
  const env = getEnv();
  return env.TOKENSCOPE_ALLOWED_HOSTS.map((host) => `${host.toLowerCase()}:${env.PORT}`);
}

export function proxy(request: NextRequest): NextResponse {
  const result = checkRequest(request, allowlist());
  if (result === "ok") return NextResponse.next();
  const message = result === "bad-host" ? "Host not allowed" : "Origin not allowed";
  return NextResponse.json(
    { error: { code: "forbidden", message } },
    { status: ERROR_STATUS.forbidden },
  );
}
