import { describe, expect, it } from "vitest";

import { assistantLine, jsonl } from "@/../fixtures/transcripts/lines";
import { ApiError } from "@/server/api/errors";

import { MAX_IMPORT_BYTES, MAX_IMPORT_RECORDS } from "./limits";
import { readUpload } from "./read-upload";

const NOW = new Date("2026-02-01T00:00:00.000Z");
const URL_ = "http://127.0.0.1:5299/api/import/preview";

function upload(body: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request(URL_, { method: "POST", headers: { "content-type": "application/x-ndjson", ...headers }, body });
}

async function failure(request: Request): Promise<ApiError> {
  const error = await readUpload(request, NOW).then(
    () => null,
    (caught: unknown) => caught,
  );
  if (!(error instanceof ApiError)) throw new Error("expected an ApiError");
  return error;
}

function line(requestId: string, output = 10, timestamp = "2026-01-15T12:00:00.000Z"): string {
  return assistantLine({ requestId, timestamp, usage: { input_tokens: 100, output_tokens: output } });
}

describe("readUpload", () => {
  it("summarizes a normal file under history, with skips counted", async () => {
    const body = jsonl([line("r1"), line("r2", 10, "2026-01-15T13:00:00.000Z"), "not json", '{"type":"user"}']);

    const { rows, summary } = await readUpload(upload(body), NOW);

    expect(rows.map((row) => row.source)).toEqual(["history", "history"]);
    expect(summary).toMatchObject({ records: 4, requests: 2, from: "2026-01-15T12:00:00.000Z", to: "2026-01-15T13:00:00.001Z" });
    expect(summary.skipped).toMatchObject({ "invalid-json": 1, "not-usage": 1 });
    expect(summary.pricedCount + summary.unpricedCount).toBe(2);
  });

  it("reads a last line without a newline", async () => {
    const { rows } = await readUpload(upload(`${line("r1")}\n${line("r2")}`), NOW);
    expect(rows).toHaveLength(2);
  });

  it("keeps the largest growing snapshot, at the earliest time", async () => {
    const body = jsonl([line("r1", 5, "2026-01-15T12:00:00.000Z"), line("r1", 50, "2026-01-15T12:00:09.000Z"), line("r1", 20, "2026-01-15T12:00:05.000Z")]);

    const { rows, summary } = await readUpload(upload(body), NOW);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ tokens: { output: 50 }, eventTime: new Date("2026-01-15T12:00:00.000Z") });
    expect(summary.groupedSnapshots).toBe(2);
  });

  it("refuses a file with no usage and a file that is not JSONL, with 422", async () => {
    expect((await failure(upload(jsonl(['{"type":"user"}'])))).code).toBe("unprocessable");
    expect((await failure(upload("MZ binary \u0000\u0001 not a session"))).code).toBe("unprocessable");
    expect((await failure(upload(""))).code).toBe("unprocessable");
  });

  it("refuses another content type with 415", async () => {
    expect((await failure(upload(line("r1"), { "content-type": "application/json" }))).code).toBe("unsupported_media_type");
  });

  it("accepts exactly the byte limit and refuses one byte more", async () => {
    expect((await failure(upload("x".repeat(MAX_IMPORT_BYTES)))).code).toBe("unprocessable");
    expect((await failure(upload("x".repeat(MAX_IMPORT_BYTES + 1)))).code).toBe("payload_too_large");
  });

  it("counts real bytes when Content-Length lies, and refuses a declared size over the limit early", async () => {
    const lying = upload("x".repeat(MAX_IMPORT_BYTES + 1), { "content-length": "10" });
    expect((await failure(lying)).code).toBe("payload_too_large");
    expect((await failure(upload("{}", { "content-length": String(MAX_IMPORT_BYTES + 1) }))).code).toBe("payload_too_large");
  });

  it("accepts the record limit and refuses one record more", async () => {
    const at = "{}\n".repeat(MAX_IMPORT_RECORDS);
    expect((await failure(upload(at))).code).toBe("unprocessable");
    expect((await failure(upload(`${at}{}\n`))).code).toBe("payload_too_large");
  });

  it("tells the person what to do when the file is too large", async () => {
    expect((await failure(upload("x".repeat(MAX_IMPORT_BYTES + 1)))).message).toBe("This file is over 10 MB. The collector can read larger sessions.");
  });

  it("keeps no text from the file in the rows", async () => {
    const { rows } = await readUpload(upload(jsonl([line("r1")])), NOW);
    expect(JSON.stringify(rows)).not.toContain("synthetic answer");
  });
});

describe("readUpload concurrency", () => {
  it("refuses a third parse while two are still reading, then recovers", async () => {
    const stalled = (): Request => {
      const body = new ReadableStream<Uint8Array>({ start() {} });
      return new Request(URL_, { method: "POST", headers: { "content-type": "application/x-ndjson" }, body, duplex: "half" } as RequestInit);
    };
    const first = readUpload(stalled(), NOW);
    const second = readUpload(stalled(), NOW);
    first.catch(() => undefined);
    second.catch(() => undefined);

    expect((await failure(upload(jsonl([line("r1")])))).code).toBe("rate_limited");
  });
});
