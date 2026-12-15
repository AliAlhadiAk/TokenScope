// Synthetic OTLP/JSON exports shaped like the Claude Code monitoring documentation. No real telemetry.

type Attr = { key: string; value: Record<string, string | number> };

export const SYNTHETIC_EMAIL = "synthetic.person@example.invalid";
export const SYNTHETIC_PROMPT = "synthetic prompt text that must never be stored";
export const SYNTHETIC_ACCOUNT = "synthetic-account-uuid-0001";

const str = (key: string, value: string): Attr => ({ key, value: { stringValue: value } });
const int = (key: string, value: number | string): Attr => ({ key, value: { intValue: String(value) } });

export type RequestEventOptions = {
  requestId?: string | null;
  sessionId?: string | null;
  sequence?: number | null;
  timestamp?: string;
  model?: string;
  input?: number | string;
  output?: number | string;
  cacheRead?: number | string;
  cacheCreation?: number | string;
  cache5m?: number | string;
  cache1h?: number | string;
  costUsd?: number | null;
  speed?: string;
};

/** One `claude_code.api_request` log record, plus identifying and prompt attributes the parser must ignore. */
export function requestEvent(options: RequestEventOptions = {}): Record<string, unknown> {
  const {
    requestId = "req_synthetic_0001",
    sessionId = "synthetic-session-1",
    sequence = 7,
    timestamp = "2026-01-15T12:00:00.000Z",
    model = "claude-sonnet-4-5",
    input = "1200",
    output = "300",
    cacheRead = "5000",
    cacheCreation = "800",
    cache5m = "800",
    cache1h = "0",
    costUsd = 0.0123,
    speed,
  } = options;
  const attributes: Attr[] = [
    str("event.name", "api_request"),
    str("event.timestamp", timestamp),
    str("user.email", SYNTHETIC_EMAIL),
    str("organization.id", SYNTHETIC_ACCOUNT),
    str("user.account_uuid", SYNTHETIC_ACCOUNT),
    str("prompt", SYNTHETIC_PROMPT),
    str("model", model),
    int("input_tokens", input),
    int("output_tokens", output),
    int("cache_read_tokens", cacheRead),
    int("cache_creation_tokens", cacheCreation),
    int("cache_creation_5m_tokens", cache5m),
    int("cache_creation_1h_tokens", cache1h),
    int("duration_ms", 1500),
  ];
  if (requestId !== null) attributes.push(str("request_id", requestId));
  if (sessionId !== null) attributes.push(str("session.id", sessionId));
  if (sequence !== null) attributes.push(int("event.sequence", sequence));
  if (costUsd !== null) attributes.push({ key: "cost_usd", value: { doubleValue: costUsd } });
  if (speed !== undefined) attributes.push(str("speed", speed));
  return { timeUnixNano: "1768478400000000000", attributes };
}

export function otherEvent(name = "user_prompt"): Record<string, unknown> {
  return {
    attributes: [str("event.name", name), str("event.timestamp", "2026-01-15T12:00:00.000Z"), str("prompt", SYNTHETIC_PROMPT)],
  };
}

export function exportOf(...logRecords: Record<string, unknown>[]): Record<string, unknown> {
  return {
    resourceLogs: [
      {
        resource: { attributes: [str("service.name", "claude-code"), str("user.email", SYNTHETIC_EMAIL)] },
        scopeLogs: [{ scope: { name: "com.anthropic.claude_code.events" }, logRecords }],
      },
    ],
  };
}
