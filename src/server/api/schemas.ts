import "server-only";
import { z } from "zod";

export const MAX_RANGE_DAYS = 400;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 500;

const MS_PER_DAY = 86_400_000;

/** UTC instants only: `z.iso.datetime()` rejects offsets other than `Z`. */
export const rangeSchema = z
  .object({ from: z.iso.datetime(), to: z.iso.datetime() })
  .refine(({ from, to }) => Date.parse(from) < Date.parse(to), { message: "from must be before to" })
  .refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= MAX_RANGE_DAYS * MS_PER_DAY, {
    message: `range is at most ${MAX_RANGE_DAYS} days`,
  });

export const limitSchema = z.coerce.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT);
