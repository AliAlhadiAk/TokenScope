import { appendFile, cp, mkdir, mkdtemp, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

import { hashId } from "@/server/identity";
import { MAX_LINE_BYTES } from "@/server/ingestion/parsers/transcript";
import { readIngestionStatus } from "@/server/ingestion/collector/status";

import { PRIVACY_FIXTURE, PRIVACY_MARKER, PROJECTS_FIXTURE, assistantLine, jsonl } from "@/../fixtures/transcripts/lines";
import { openHarness } from "./helpers";
import type { Harness } from "./helpers";

let harness: Harness | undefined;

async function open(fixture?: string): Promise<Harness> {
  harness = await openHarness(fixture);
  return harness;
}

afterEach(async () => {
  await harness?.close();
  harness = undefined;
  vi.restoreAllMocks();
});

const line = (requestId: string, output = 10): string =>
  assistantLine({ requestId, usage: { input_tokens: 100, output_tokens: output } });

describe("scanOnce", () => {
  it("backfills the fixture folder with one row per request and counts every skip", async () => {
    const h = await open(PROJECTS_FIXTURE);

    const result = await h.scan();

    expect(result).toMatchObject({ files: 2, lines: 16, inserted: 7, fileErrors: 0, complete: true });
    expect(result.skipped).toEqual({
      "invalid-json": 1, "not-usage": 3, "no-identity": 1, "bad-timestamp": 1, "bad-tokens": 1, "too-long": 0,
    });
    const rows = await h.rows();
    expect(rows).toHaveLength(7);
    expect(rows.every((row) => row.source === "claude-local")).toBe(true);
  });

  it("stores a request at the earliest snapshot time of the batch and never moves it later", async () => {
    const h = await open(PROJECTS_FIXTURE);
    const key = hashId("request", "req_syn_001");
    const storedTime = async (): Promise<string | undefined> =>
      (await h.pool.query<{ t: Date }>("SELECT event_time AS t FROM api_requests WHERE event_key = $1", [key])).rows[0]?.t.toISOString();
    await h.scan();
    const first = await storedTime();
    await appendFile(
      join(h.root, "-synthetic-alpha", "0001-session.jsonl"),
      jsonl([assistantLine({ requestId: "req_syn_001", timestamp: "2026-01-15T11:30:00.000Z", usage: { input_tokens: 5000, output_tokens: 500 } })]),
    );

    const second = await h.scan();

    expect(first).toBe("2026-01-15T10:00:05.000Z");
    expect(second.updated).toBe(1);
    expect(await storedTime()).toBe("2026-01-15T10:00:05.000Z");
  });

  it("keeps the largest snapshot of a growing request, never the sum", async () => {
    const h = await open(PROJECTS_FIXTURE);

    await h.scan();

    const request = (await h.rows()).find((row) => row.event_key === hashId("request", "req_syn_001"));
    expect(request).toMatchObject({ output_tokens: 90, cost_microdollars: 2_700, cost_origin: "rate-card" });
  });

  it("prices reported cost first, then the rate card, and leaves the rest unpriced", async () => {
    const h = await open(PROJECTS_FIXTURE);

    await h.scan();

    const byKey = new Map((await h.rows()).map((row) => [row.event_key, row]));
    expect(byKey.get(hashId("request", "req_syn_002"))).toMatchObject({ cost_microdollars: 12_300, cost_origin: "reported" });
    expect(byKey.get(hashId("request", "req_syn_004"))?.cost_microdollars).toBeNull();
    expect(byKey.get(hashId("request", "req_syn_005"))?.cost_microdollars).toBeNull();
    expect(byKey.get(hashId("message", "msg_syn_003"))?.cost_origin).toBe("rate-card");
  });

  it("adds nothing on a second scan of unchanged files", async () => {
    const h = await open(PROJECTS_FIXTURE);
    await h.scan();

    const second = await h.scan();

    expect(second).toMatchObject({ lines: 0, inserted: 0, updated: 0 });
    expect(await h.requestCount()).toBe(7);
  });

  it("picks up appended lines on the next scan", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    await writeFile(file, jsonl([line("req_a")]));
    await h.scan();
    await appendFile(file, jsonl([line("req_b"), line("req_c")]));

    const second = await h.scan();

    expect(second).toMatchObject({ lines: 2, inserted: 2 });
    expect(await h.requestCount()).toBe(3);
  });

  it("waits for an incomplete trailing line and counts it once completed", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    const text = line("req_partial");
    await writeFile(file, jsonl([line("req_whole")]) + text.slice(0, 40));
    const first = await h.scan();
    await appendFile(file, `${text.slice(40)}\n`);

    const second = await h.scan();

    expect(first).toMatchObject({ inserted: 1, lines: 1 });
    expect(first.skipped["invalid-json"]).toBe(0);
    expect(second).toMatchObject({ inserted: 1, lines: 1 });
    expect(await h.requestCount()).toBe(2);
  });

  it("replaces a stored snapshot with a larger one that arrives in a later scan", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    await writeFile(file, jsonl([line("req_grow", 5)]));
    await h.scan();
    await appendFile(file, jsonl([line("req_grow", 50)]));

    const second = await h.scan();

    expect(second).toMatchObject({ inserted: 0, updated: 1 });
    expect((await h.rows())[0]?.output_tokens).toBe(50);
  });

  it("adds no request for a copied file", async () => {
    const h = await open(PROJECTS_FIXTURE);
    await h.scan();
    await cp(join(h.root, "-synthetic-beta"), join(h.root, "-synthetic-copy"), { recursive: true });

    const second = await h.scan();

    expect(second).toMatchObject({ files: 3, lines: 2, inserted: 0, updated: 0 });
    expect(await h.requestCount()).toBe(7);
  });

  it("rescans a truncated file without adding requests", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    await writeFile(file, jsonl([line("req_t1"), line("req_t2"), line("req_t3")]));
    await h.scan();
    await writeFile(file, jsonl([line("req_t1"), line("req_t4")]));

    const second = await h.scan();

    expect(second).toMatchObject({ restarted: 1, inserted: 1, unchanged: 1 });
    expect(await h.requestCount()).toBe(4);
  });

  it("rescans a replaced file of the same size", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    await writeFile(file, jsonl([line("req_s1")]));
    await h.scan();
    await writeFile(file, jsonl([line("req_s2")]));

    const second = await h.scan();

    expect((await stat(file)).size).toBe(Buffer.byteLength(jsonl([line("req_s1")])));
    expect(second).toMatchObject({ restarted: 1, inserted: 1 });
    expect(await h.requestCount()).toBe(2);
  });

  it("adds nothing when a restart lost the checkpoint after the rows committed", async () => {
    const h = await open(PROJECTS_FIXTURE);
    await h.scan();
    await h.pool.query("DELETE FROM collector_checkpoints");

    const second = await h.scan();

    expect(second).toMatchObject({ lines: 16, inserted: 0, updated: 0 });
    expect(await h.requestCount()).toBe(7);
  });

  it("resumes from the saved offset after a restart", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    await writeFile(file, jsonl([line("req_r1")]));
    await h.scan();
    await appendFile(file, jsonl([line("req_r2")]));

    const afterRestart = await h.scan();

    const saved = await h.pool.query<{ byte_offset: number }>("SELECT byte_offset FROM collector_checkpoints");
    expect(afterRestart.lines).toBe(1);
    expect(saved.rows[0]?.byte_offset).toBe((await stat(file)).size);
  });

  it("stores a valid snapshot at its own time when a duplicate has an unwritable year-0000 time", async () => {
    const h = await open();
    await writeFile(join(h.root, "session.jsonl"), jsonl([
      assistantLine({ requestId: "req_y0", timestamp: "2026-01-15T10:00:05.000Z", usage: { input_tokens: 100, output_tokens: 10 } }),
      assistantLine({ requestId: "req_y0", timestamp: "0000-01-01T00:00:00Z", usage: { input_tokens: 100, output_tokens: 5 } }),
    ]));

    const result = await h.scan();

    const stored = await h.pool.query<{ t: Date }>("SELECT event_time AS t FROM api_requests");
    expect(result).toMatchObject({ inserted: 1, writeSkipped: 1 });
    expect(stored.rows.map((row) => row.t.toISOString())).toEqual(["2026-01-15T10:00:05.000Z"]);
  });

  it("skips a line over the limit without failing the file", async () => {
    const h = await open();
    const file = join(h.root, "session.jsonl");
    await writeFile(file, jsonl([`{"pad":"${"x".repeat(MAX_LINE_BYTES)}"}`, line("req_after_long")]));

    const result = await h.scan();

    expect(result.skipped["too-long"]).toBe(1);
    expect(result.inserted).toBe(1);
  });

  it("leaves file contents and modification times unchanged", async () => {
    const h = await open(PROJECTS_FIXTURE);
    const file = join(h.root, "-synthetic-alpha", "0001-session.jsonl");
    const before = { text: await readFile(file), mtime: (await stat(file)).mtimeMs };

    await h.scan();
    await h.scan();

    expect(await readFile(file)).toEqual(before.text);
    expect((await stat(file)).mtimeMs).toBe(before.mtime);
  });

  it("reads only .jsonl files and does not follow links", async () => {
    const h = await open();
    const outside = await mkdtemp(join(tmpdir(), "tokenscope-outside-"));
    await writeFile(join(outside, "linked.jsonl"), jsonl([line("req_outside")]));
    await mkdir(join(h.root, "nested", "deeper"), { recursive: true });
    await writeFile(join(h.root, "nested", "deeper", "inside.jsonl"), jsonl([line("req_inside")]));
    await writeFile(join(h.root, "nested", "notes.txt"), jsonl([line("req_txt")]));
    await symlink(outside, join(h.root, "link"), "junction");

    const result = await h.scan();

    expect(result).toMatchObject({ files: 1, inserted: 1 });
  });

  it("stores, logs and reports nothing from fields outside the allowlist", async () => {
    const logged: string[] = [];
    vi.spyOn(console, "log").mockImplementation((text: unknown) => void logged.push(String(text)));
    vi.spyOn(console, "error").mockImplementation((text: unknown) => void logged.push(String(text)));
    const h = await open(PRIVACY_FIXTURE);

    await h.scan();

    const stored = await h.pool.query("SELECT * FROM api_requests");
    const keys = await h.pool.query("SELECT * FROM request_keys");
    const checkpoints = await h.pool.query("SELECT * FROM collector_checkpoints");
    const status = await readIngestionStatus(true, h.pool);
    const everything = JSON.stringify([stored.rows, keys.rows, checkpoints.rows, status, logged]);
    expect(stored.rows).toHaveLength(1);
    expect(everything).not.toContain(PRIVACY_MARKER);
    expect(everything).not.toContain("synthetic-user");
    expect(everything).not.toContain("secret-project");
    expect(everything).not.toContain("syn-session-private");
    expect(everything).not.toContain("req_syn_private");
    expect(everything).not.toContain(h.root);
  });
});
