import { afterEach, describe, expect, it, vi } from "vitest";

import { exitUnlessBindAllowed } from "@/server/security/bind-guard";
import { enforceStartup } from "@/server/security/startup";

const DB = "postgres://127.0.0.1:55432/db";

class ExitCalled extends Error {}

function trapExit() {
  const exit = vi.spyOn(process, "exit").mockImplementation(() => {
    throw new ExitCalled();
  });
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const stderr = vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  return { exit, stderr };
}

afterEach(() => vi.restoreAllMocks());

describe("exitUnlessBindAllowed", () => {
  it("exits 1 for an unset hostname without a signal", () => {
    const { exit } = trapExit();

    expect(() => exitUnlessBindAllowed({ hostname: undefined, publishedLoopback: false, gateway: false })).toThrow(ExitCalled);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("does not exit for loopback or a signal", () => {
    const { exit } = trapExit();
    exitUnlessBindAllowed({ hostname: "127.0.0.1", publishedLoopback: false, gateway: false });
    exitUnlessBindAllowed({ hostname: undefined, publishedLoopback: true, gateway: false });

    expect(exit).not.toHaveBeenCalled();
  });
});

describe("enforceStartup", () => {
  it("exits 1 on a bad environment and names the variable, not its value", () => {
    const { exit, stderr } = trapExit();

    expect(() => enforceStartup({ DATABASE_URL: DB, TOKENSCOPE_PORT: "marker-value-1234" }, true)).toThrow(ExitCalled);
    expect(exit).toHaveBeenCalledWith(1);
    const written = JSON.stringify(stderr.mock.calls);
    expect(written).toContain("TOKENSCOPE_PORT");
    expect(written).not.toContain("marker-value-1234");
  });

  it("refuses an unset HOSTNAME in production but not outside it", () => {
    const { exit } = trapExit();
    enforceStartup({ DATABASE_URL: DB }, false);
    expect(exit).not.toHaveBeenCalled();

    expect(() => enforceStartup({ DATABASE_URL: DB }, true)).toThrow(ExitCalled);
  });

  it("allows production on loopback", () => {
    const { exit } = trapExit();
    enforceStartup({ DATABASE_URL: DB, HOSTNAME: "127.0.0.1" }, true);

    expect(exit).not.toHaveBeenCalled();
  });
});
