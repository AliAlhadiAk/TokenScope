// Shared helpers for TokenScope Claude Code hooks (Node, no dependencies).
// Hook contract: JSON on stdin. Exit 2 blocks a PreToolUse call and sends stderr to Claude.

export async function readInput() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export function block(message) {
  process.stderr.write(`TokenScope guard: ${message}\n`);
  process.exit(2);
}

export function allow() {
  process.exit(0);
}

export function addContext(eventName, text) {
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName: eventName, additionalContext: text } }),
  );
  process.exit(0);
}

// Normalize a path to forward slashes for matching on Windows and Unix.
export function norm(p) {
  return String(p ?? '').replace(/\\/g, '/');
}

// Text a write-style tool is about to put on disk.
export function incomingText(toolInput) {
  const ti = toolInput ?? {};
  const parts = [];
  if (typeof ti.content === 'string') parts.push(ti.content);
  if (typeof ti.new_string === 'string') parts.push(ti.new_string);
  if (Array.isArray(ti.edits)) {
    for (const e of ti.edits) if (e && typeof e.new_string === 'string') parts.push(e.new_string);
  }
  return parts.join('\n');
}
