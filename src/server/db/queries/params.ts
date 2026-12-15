import "server-only";
import { z } from "zod";

import { sourceSchema } from "@/lib/contracts";
import { ApiError } from "@/server/api/errors";
import { limitSchema, rangeSchema } from "@/server/api/schemas";

import { BUCKETS } from "./types";
import type { Bucket, Range } from "./types";

const summarySchema = z.strictObject({ source: sourceSchema, from: z.string(), to: z.string() });
const seriesSchema = summarySchema.extend({ bucket: z.enum(BUCKETS).optional() });
const modelsSchema = summarySchema.extend({ limit: limitSchema });

function invalid(message: string): ApiError {
  return new ApiError("invalid_request", message);
}

/** Query string as an object. Repeated parameters are rejected so one value never silently wins. */
function queryObject(request: Request): Record<string, string> {
  const entries = [...new URL(request.url).searchParams.entries()];
  const object = Object.fromEntries(entries);
  if (Object.keys(object).length !== entries.length) throw invalid("Repeated query parameter");
  return object;
}

function parseWith<S extends z.ZodType>(schema: S, request: Request): z.infer<S> {
  const parsed = schema.safeParse(queryObject(request));
  if (!parsed.success) {
    throw invalid(`Invalid parameter: ${parsed.error.issues.map((issue) => issue.path.join(".")).join(", ")}`);
  }
  return parsed.data;
}

function toRange(input: { source: Range["source"]; from: string; to: string }): Range {
  const range = rangeSchema.safeParse({ from: input.from, to: input.to });
  if (!range.success) throw invalid(range.error.issues.map((issue) => issue.message).join("; "));
  return { source: input.source, from: new Date(range.data.from), to: new Date(range.data.to) };
}

export function parseSummaryQuery(request: Request): Range {
  return toRange(parseWith(summarySchema, request));
}

export function parseSeriesQuery(request: Request): { range: Range; bucket: Bucket | undefined } {
  const parsed = parseWith(seriesSchema, request);
  return { range: toRange(parsed), bucket: parsed.bucket };
}

export function parseModelsQuery(request: Request): { range: Range; limit: number } {
  const parsed = parseWith(modelsSchema, request);
  return { range: toRange(parsed), limit: parsed.limit };
}
