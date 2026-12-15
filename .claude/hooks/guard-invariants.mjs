// PreToolUse (Edit|Write|MultiEdit): catch the most mechanical invariant violations.
// Heuristic by design: it blocks obvious mistakes and explains how to proceed.
import { readInput, block, allow, norm, incomingText } from './lib.mjs';

const input = await readInput();
const filePath = norm(input.tool_input?.file_path);
const text = incomingText(input.tool_input);
if (!filePath || !text) allow();

const isDoc = /\.(md|mdx|txt)$/i.test(filePath) || /(^|\/)\.claude\//.test(filePath);
const isTest = /\.test\.[cm]?[jt]sx?$/.test(filePath) || /(^|\/)(tests?|fixtures)\//.test(filePath);
const isSecurityModule = /(^|\/)src\/server\/security\//.test(filePath);
const isCode = /\.(ts|tsx|js|jsx|mjs|cjs|sql|ya?ml|json|sh|ps1|dockerfile)$/i.test(filePath) ||
  /(^|\/)Dockerfile$/.test(filePath);

// 1. Never bind all interfaces in code or config (tests and the guard module may mention it).
// Exception: inside a container the app must bind all interfaces for the port mapping to work.
// Mark that one line (or the line above it, since Dockerfiles forbid trailing comments) with `in-container-bind`; the host-side 127.0.0.1: publish is the real boundary.
const IN_CONTAINER_MARK = 'in-container-bind';
const ALL_IFACES = /(?:^|[^\d.])0\.0\.0\.0(?:[^\d.]|$)/;
const lines = text.split('\n');
const bindsAll = lines.some(
  (line, i) =>
    ALL_IFACES.test(line) &&
    !line.includes(IN_CONTAINER_MARK) &&
    !(lines[i - 1] ?? '').includes(IN_CONTAINER_MARK),
);
if (isCode && !isDoc && !isTest && !isSecurityModule && bindsAll) {
  block(
    `0.0.0.0 in ${filePath}. TokenScope has no authentication and binds loopback only. ` +
      `If you are writing the bind guard, put it under src/server/security/. ` +
      `In a Dockerfile or compose file the container-side bind may be 0.0.0.0 if that line carries ` +
      `the comment "${IN_CONTAINER_MARK}" and the host publish is 127.0.0.1:HOST:CONTAINER.`,
  );
}

// 2. Compose files: every published port must carry the loopback prefix.
if (/(^|\/)(docker-)?compose[^/]*\.ya?ml$/i.test(filePath)) {
  const portLine = /^\s*-\s*["']?(?!127\.0\.0\.1:|\[::1\]:)(?:\$\{[^}]+\}|\d+)(?::|\s*$)/m;
  const inPorts = /ports:\s*\n((?:\s*-\s*.+\n?)+)/g;
  let m;
  while ((m = inPorts.exec(text))) {
    if (portLine.test(m[1])) {
      block(`a published port in ${filePath} lacks the 127.0.0.1: prefix. Use "127.0.0.1:HOST:CONTAINER".`);
    }
  }
}

// 3. MCP code must not contain write-looking SQL.
if (/(^|\/)src\/(server|app)\/mcp\//.test(filePath) && !isDoc && !isTest) {
  const writeSql = /\b(?:INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|DROP\s+(?:TABLE|VIEW|DATABASE|SCHEMA|MATERIALIZED)|ALTER\s+(?:TABLE|VIEW)|TRUNCATE\b|GRANT\s|CALL\s+refresh_continuous_aggregate)/i;
  if (writeSql.test(text)) {
    block(`write-looking SQL in ${filePath}. MCP is read-only: fixed SELECT reports only.`);
  }
}

// 4. Unknown cost must stay NULL, not zero.
if (/(^|\/)src\//.test(filePath) && !isTest) {
  const zeroCost = /\bcost\w*\s*(?:\?\?|\|\|)\s*0\b|COALESCE\(\s*cost\w*\s*,\s*0\s*\)/i;
  if (zeroCost.test(text)) {
    block(`defaulting a cost to 0 in ${filePath}. Unknown cost is NULL (unpriced), never 0.`);
  }
}

// 5. Wildcard CORS.
if (isCode && !isDoc && /Access-Control-Allow-Origin['"\]\s]*[:,=]\s*['"]\*['"]/i.test(text)) {
  block(`wildcard CORS in ${filePath}. Validate Host and Origin against the allowlist instead.`);
}

// 6. Shipping real transcript-looking content into fixtures or tests.
if (isTest && /"(?:content|text)"\s*:\s*"(?:[^"\\]|\\.){400,}"/.test(text)) {
  block(
    `very long text content in ${filePath} looks like a real transcript line. ` +
      `Fixtures must be minimal, synthetic usage records.`,
  );
}

allow();
