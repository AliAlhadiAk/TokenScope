import "server-only";

import type { getPool } from "@/server/db/pool";

export type Pool = ReturnType<typeof getPool>;

export type Checkpoint = {
  byteOffset: number;
  sizeBytes: number;
  headHash: string | null;
  headLength: number | null;
};

const LOAD_ALL = `
SELECT file_hash, byte_offset, size_bytes, head_hash, head_length
FROM collector_checkpoints`;

const SAVE = `
INSERT INTO collector_checkpoints (file_hash, byte_offset, size_bytes, head_hash, head_length, updated_at)
VALUES ($1, $2, $3, $4, $5, now())
ON CONFLICT (file_hash) DO UPDATE SET
  byte_offset = EXCLUDED.byte_offset, size_bytes = EXCLUDED.size_bytes,
  head_hash = EXCLUDED.head_hash, head_length = EXCLUDED.head_length, updated_at = now()`;

type CheckpointRow = {
  file_hash: string;
  byte_offset: number;
  size_bytes: number;
  head_hash: string | null;
  head_length: number | null;
};

/** @returns Every saved checkpoint, keyed by file hash. */
export async function loadCheckpoints(pool: Pool): Promise<Map<string, Checkpoint>> {
  const result = await pool.query<CheckpointRow>(LOAD_ALL);
  return new Map(
    result.rows.map((row) => [
      row.file_hash,
      { byteOffset: row.byte_offset, sizeBytes: row.size_bytes, headHash: row.head_hash, headLength: row.head_length },
    ]),
  );
}

/** Saved only after the rows read up to `byteOffset` have committed. */
export async function saveCheckpoint(pool: Pool, fileHash: string, checkpoint: Checkpoint): Promise<void> {
  await pool.query(SAVE, [
    fileHash,
    checkpoint.byteOffset,
    checkpoint.sizeBytes,
    checkpoint.headHash,
    checkpoint.headLength,
  ]);
}
