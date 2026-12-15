import "server-only";
import { z } from "zod";

/** The only attribute keys read from an event. Anything else (email, account ids, prompts) is never copied. */
export const ALLOWED_ATTRIBUTES = [
  "event.name",
  "event.timestamp",
  "event.sequence",
  "session.id",
  "request_id",
  "model",
  "cost_usd",
  "cost_usd_micros",
  "input_tokens",
  "output_tokens",
  "cache_read_tokens",
  "cache_creation_tokens",
  "cache_creation_5m_tokens",
  "cache_creation_1h_tokens",
  "speed",
] as const;

export type AllowedAttribute = (typeof ALLOWED_ATTRIBUTES)[number];
export type Attributes = Partial<Record<AllowedAttribute, string | number>>;

const ALLOWED = new Set<string>(ALLOWED_ATTRIBUTES);

const attributeSchema = z.object({
  key: z.string(),
  value: z
    .object({
      stringValue: z.unknown().optional(),
      intValue: z.unknown().optional(),
      doubleValue: z.unknown().optional(),
    })
    .optional(),
});

function scalarOf(value: { stringValue?: unknown; intValue?: unknown; doubleValue?: unknown }): string | number | null {
  const { stringValue, intValue, doubleValue } = value;
  if (typeof stringValue === "string") return stringValue;
  if (typeof intValue === "string" || typeof intValue === "number") return intValue;
  if (typeof doubleValue === "number" || typeof doubleValue === "string") return doubleValue;
  return null;
}

/**
 * Copies the allowlisted attributes of one log record into a new object.
 * @param attributes The record's `attributes` value; anything that is not an array yields nothing.
 */
export function pickAttributes(attributes: unknown): Attributes {
  const picked: Attributes = {};
  if (!Array.isArray(attributes)) return picked;
  for (const entry of attributes as unknown[]) {
    const parsed = attributeSchema.safeParse(entry);
    if (!parsed.success || !ALLOWED.has(parsed.data.key) || !parsed.data.value) continue;
    const scalar = scalarOf(parsed.data.value);
    if (scalar !== null) picked[parsed.data.key as AllowedAttribute] = scalar;
  }
  return picked;
}

const DIGITS = /^\d{1,16}$/;

/** OTLP JSON sends 64-bit integers as strings. @returns A non-negative safe integer, or null. */
export function toCount(value: string | number | undefined): number | null {
  if (typeof value === "number") return Number.isSafeInteger(value) && value >= 0 ? value : null;
  if (typeof value !== "string" || !DIGITS.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

/** @returns A finite non-negative number, or null. */
export function toNonNegative(value: string | number | undefined): number | null {
  const parsed = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}
