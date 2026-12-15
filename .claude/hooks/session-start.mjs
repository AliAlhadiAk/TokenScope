// SessionStart: put the non-negotiables in front of the model every session.
import { describePlan, findRoot } from './plan.mjs';

const lines = [
  'TokenScope invariants (see CLAUDE.md, SECURITY.md, docs/DECISIONS.md):',
  '- Sources (live, claude-local, history, demo) are never combined, summed, or deduplicated across each other.',
  '- Cost = integer microdollars; NULL means unpriced, never 0. Costs are estimates.',
  '- MCP is read-only fixed SQL (read-only transaction, 5 s timeout). No arbitrary SQL.',
  '- Loopback only, no auth. Ports publish as 127.0.0.1:HOST:CONTAINER.',
  '- Never read .env or real transcripts under ~/.claude/projects; use fixtures/.',
  '- Never run `docker compose down -v`, drop/truncate tables, or force-push.',
  '- Reference repo m-jovanovic/tokenscope is a design reference only; do not copy its code.',
];
try {
  lines.push(describePlan(findRoot(process.cwd())));
} catch {
  lines.push('Build plan: docs/plan/steps.json could not be read. Fix it before writing application code.');
}
process.stdout.write(lines.join('\n') + '\n');
