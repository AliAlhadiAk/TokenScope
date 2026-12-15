import "server-only";

export const MAX_IMPORT_BYTES = 10 * 1024 * 1024;
export const MAX_IMPORT_RECORDS = 50_000;
export const PREVIEW_TTL_MS = 10 * 60 * 1000;
export const MAX_PREVIEWS = 5;
export const IMPORT_CONTENT_TYPE = "application/x-ndjson";
