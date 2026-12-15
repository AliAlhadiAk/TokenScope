import "server-only";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { from as copyFrom } from "pg-copy-streams";
import type { PoolClient } from "pg";

import type { UsageRow } from "@/lib/contracts";
import {
  encodeHeader,
  encodeInt8,
  encodeText,
  encodeTimestamptz,
  encodeTrailer,
  encodeTuple,
} from "@/server/db/copy/binary";

const COPY_STATEMENT = `COPY api_requests (
  source, event_key, event_time, session_hash, model, input_tokens, output_tokens,
  cache_read_tokens, cache_write_tokens, cache_write_5m_tokens, cache_write_1h_tokens,
  cost_microdollars, cost_origin, price_version
) FROM STDIN WITH (FORMAT binary)`;

function encodeRow(row: UsageRow): Buffer {
  const { tokens, cost } = row;
  return encodeTuple([
    encodeText(row.source),
    encodeText(row.eventKey),
    encodeTimestamptz(row.eventTime),
    encodeText(row.sessionHash),
    encodeText(row.model),
    encodeInt8(tokens.input),
    encodeInt8(tokens.output),
    encodeInt8(tokens.cacheRead),
    encodeInt8(tokens.cacheWrite),
    encodeInt8(tokens.cacheWrite5m),
    encodeInt8(tokens.cacheWrite1h),
    encodeInt8(cost.microdollars),
    encodeText(cost.origin),
    encodeText(cost.priceVersion),
  ]);
}

function* encodeAll(rows: readonly UsageRow[]): Generator<Buffer> {
  yield encodeHeader();
  for (const row of rows) yield encodeRow(row);
  yield encodeTrailer();
}

/** Streams rows into `api_requests` with binary COPY on the client's open transaction. */
export async function copyRows(client: PoolClient, rows: readonly UsageRow[]): Promise<void> {
  if (rows.length === 0) return;
  await pipeline(Readable.from(encodeAll(rows)), client.query(copyFrom(COPY_STATEMENT)));
}
