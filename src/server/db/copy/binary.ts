import "server-only";
const SIGNATURE = Buffer.from("PGCOPY\n\xff\r\n\0", "latin1");
const POSTGRES_EPOCH_UNIX_MS = 946_684_800_000n;
const MICROSECONDS_PER_MILLISECOND = 1000n;
const NULL_LENGTH = -1;
const END_OF_DATA = -1;

/** A column value already encoded for binary COPY, or null for SQL NULL. */
export type EncodedField = Buffer | null;

/** @returns The COPY header: signature, no flags, no header extension. */
export function encodeHeader(): Buffer {
  const header = Buffer.alloc(SIGNATURE.length + 8);
  SIGNATURE.copy(header);
  return header;
}

/** @returns The COPY trailer, a tuple count of -1. */
export function encodeTrailer(): Buffer {
  const trailer = Buffer.alloc(2);
  trailer.writeInt16BE(END_OF_DATA);
  return trailer;
}

/** Encodes a `text` value as UTF-8. */
export function encodeText(value: string | null): EncodedField {
  return value === null ? null : Buffer.from(value, "utf8");
}

/**
 * Encodes an `int8` value.
 * @throws RangeError when a number is not a safe integer, or the value does not fit in 64 bits.
 */
export function encodeInt8(value: number | bigint | null): EncodedField {
  if (value === null) return null;
  if (typeof value === "number" && !Number.isSafeInteger(value)) {
    throw new RangeError("int8 value must be a safe integer");
  }
  const field = Buffer.alloc(8);
  field.writeBigInt64BE(BigInt(value));
  return field;
}

/**
 * Encodes a `timestamptz` as microseconds since 2000-01-01 UTC.
 * @throws RangeError when the date is invalid.
 */
export function encodeTimestamptz(value: Date | null): EncodedField {
  if (value === null) return null;
  const milliseconds = value.getTime();
  if (!Number.isFinite(milliseconds)) throw new RangeError("timestamptz value must be a valid date");
  const field = Buffer.alloc(8);
  field.writeBigInt64BE((BigInt(milliseconds) - POSTGRES_EPOCH_UNIX_MS) * MICROSECONDS_PER_MILLISECOND);
  return field;
}

/** @returns One tuple: field count, then each field's length and bytes. */
export function encodeTuple(fields: readonly EncodedField[]): Buffer {
  const parts: Buffer[] = [];
  const count = Buffer.alloc(2);
  count.writeInt16BE(fields.length);
  parts.push(count);
  for (const field of fields) {
    const length = Buffer.alloc(4);
    length.writeInt32BE(field === null ? NULL_LENGTH : field.length);
    parts.push(length);
    if (field !== null) parts.push(field);
  }
  return Buffer.concat(parts);
}
