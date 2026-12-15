import { afterEach, describe, expect, it, vi } from "vitest";

import { log } from "@/server/log";

describe("log", () => {
  afterEach(() => vi.restoreAllMocks());

  it("writes one JSON line with level, event and fields", () => {
    const spy = vi.spyOn(console, "log").mockImplementation(() => undefined);

    log.info("batch.written", { rows: 3, source: "live" });

    const parsed = JSON.parse(String(spy.mock.calls[0]?.[0])) as Record<string, unknown>;
    expect(parsed).toMatchObject({ level: "info", event: "batch.written", rows: 3, source: "live" });
  });

  it("sends warnings and errors to stderr", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);

    log.warn("slow");
    log.error("failed", { errorCode: "E_X" });

    expect(spy).toHaveBeenCalledTimes(2);
  });
});
