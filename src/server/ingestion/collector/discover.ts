import "server-only";
import { readdir } from "node:fs/promises";
import { join, relative, sep } from "node:path";

import { hashId } from "@/server/identity";

const TRANSCRIPT_EXTENSION = ".jsonl";

/** `path` is used to open the file and is never stored, logged, or returned by a route. */
export type DiscoveredFile = { path: string; fileHash: string };

export type Discovery = { files: DiscoveredFile[]; unreadableDirectories: number };

/**
 * The file key hashes the path relative to the root, with `/` separators, so it is the same on
 * every platform and does not change when the root is mounted somewhere else.
 */
export function fileHashOf(root: string, path: string): string {
  return hashId("file", relative(root, path).split(sep).join("/"));
}

/**
 * Finds `.jsonl` files under `root`, recursively. Symbolic links are not followed, so a link
 * cannot lead the collector outside the root or into a loop.
 * @returns Files in a stable order, and how many directories could not be read.
 */
export async function discoverTranscripts(root: string): Promise<Discovery> {
  const files: DiscoveredFile[] = [];
  const pending = [root];
  let unreadableDirectories = 0;
  for (let directory = pending.pop(); directory !== undefined; directory = pending.pop()) {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      unreadableDirectories += 1;
      continue;
    }
    for (const entry of entries) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) pending.push(path);
      else if (entry.isFile() && entry.name.endsWith(TRANSCRIPT_EXTENSION)) files.push({ path, fileHash: fileHashOf(root, path) });
    }
  }
  files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  return { files, unreadableDirectories };
}
