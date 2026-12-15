// PostToolUse (Edit|Write|MultiEdit): nudge toward the right project skill after risky edits.
import { readInput, allow, addContext, norm } from './lib.mjs';

const input = await readInput();
const filePath = norm(input.tool_input?.file_path);
if (!filePath) allow();

const reminders = [
  [/(^|\/)db\/migrations\//, 'Schema changed: follow the add-migration skill and re-run verify-ingestion on a disposable database.'],
  [/(^|\/)src\/server\/pricing\//, 'Pricing changed: follow update-rate-card (bump the date label, keep unknown models NULL, decide how history is treated).'],
  [/(^|\/)src\/server\/ingestion\//, 'Ingestion changed: run the verify-ingestion skill (replay, restart recovery, growing snapshots, aggregate equality).'],
  [/(^|\/)src\/(server|app)\/mcp\//, 'MCP changed: confirm read-only, fixed SQL, 5 s timeout, and source/bounds/coverage in responses; run security-review.'],
  [/(^|\/)src\/server\/security\/|(^|\/)src\/middleware\.ts$|(^|\/)(docker-)?compose[^/]*\.ya?ml$|(^|\/)Dockerfile$/, 'Network surface changed: run the security-review skill (loopback bind, Host/Origin checks, port prefixes).'],
  [/(^|\/)src\/app\/(v1|api|mcp)\//, 'Route changed: add tests for rejected Host, rejected Origin, and oversized body; update the route table in .claude/rules/api-routes.md.'],
  [/(^|\/)src\/server\/env\.ts$|(^|\/)\.env\.example$/, 'Env config changed: keep docs/ENVIRONMENT.md, .env.example, and the Zod schema in src/server/env.ts in sync.'],
  [/(^|\/)package\.json$/, 'package.json changed: if scripts or pinned versions changed, update docs/ENVIRONMENT.md (commands) and docs/TECH-REFERENCE.md (version table).'],
];

for (const [pattern, message] of reminders) {
  if (pattern.test(filePath)) addContext('PostToolUse', message);
}

allow();
