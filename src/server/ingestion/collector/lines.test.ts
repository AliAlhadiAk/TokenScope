import { describe, expect, it } from "vitest";

import { LineSplitter } from "@/server/ingestion/collector/lines";
import type { LineEvent } from "@/server/ingestion/collector/lines";

function split(chunks: readonly string[], max?: number): LineEvent[] {
  const splitter = new LineSplitter(max);
  const events: LineEvent[] = [];
  let offset = 0;
  for (const chunk of chunks) {
    const bytes = Buffer.from(chunk, "utf8");
    events.push(...splitter.push(bytes, offset));
    offset += bytes.length;
  }
  return events;
}

describe("LineSplitter", () => {
  it("reports complete lines with the offset after their newline", () => {
    expect(split(["a\nbc\n"])).toEqual([
      { kind: "line", text: "a", end: 2 },
      { kind: "line", text: "bc", end: 5 },
    ]);
  });

  it("holds back an incomplete trailing line", () => {
    expect(split(["a\nbc"])).toEqual([{ kind: "line", text: "a", end: 2 }]);
  });

  it("joins a line split across chunks", () => {
    expect(split(["ab", "c\n"])).toEqual([{ kind: "line", text: "abc", end: 4 }]);
  });

  it("drops a carriage return before the newline", () => {
    expect(split(["a\r\n"])).toEqual([{ kind: "line", text: "a", end: 3 }]);
  });

  it("keeps a multi-byte character split across chunks intact", () => {
    const bytes = Buffer.from("é\n", "utf8");
    const splitter = new LineSplitter();

    const events = [...splitter.push(bytes.subarray(0, 1), 0), ...splitter.push(bytes.subarray(1), 1)];

    expect(events).toEqual([{ kind: "line", text: "é", end: 3 }]);
  });

  it("reports a line over the limit as too long and continues after it", () => {
    expect(split(["abcd", "ef\nok\n"], 5)).toEqual([
      { kind: "too-long", end: 7 },
      { kind: "line", text: "ok", end: 10 },
    ]);
  });

  it("accepts a line exactly at the limit", () => {
    expect(split(["abcde\n"], 5)).toEqual([{ kind: "line", text: "abcde", end: 6 }]);
  });
});
