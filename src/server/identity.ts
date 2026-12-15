import "server-only";
import { createHash } from "node:crypto";

export type IdKind = "request" | "message" | "session" | "file" | "event";

/** JSON encoding keeps ("a", "bc") and ("ab", "c") distinct. */
export function hashId(kind: IdKind, ...parts: string[]): string {
  return createHash("sha256")
    .update(JSON.stringify([kind, ...parts]))
    .digest("hex");
}
