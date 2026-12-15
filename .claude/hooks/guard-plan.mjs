// PreToolUse (Edit|Write|MultiEdit): application code changes only on the branch of the step that owns it.
import { readInput, block, allow } from './lib.mjs';
import { currentBranch, findRoot, loadSteps, refuseEdit, toRepoPath } from './plan.mjs';

const input = await readInput();
const target = input.tool_input?.file_path;
if (!target) allow();

// The branch comes from the checkout holding the file, so agents in worktrees are judged by their own branch.
const root = findRoot(target);
const projectRoot = findRoot(process.env.CLAUDE_PROJECT_DIR ?? process.cwd());
const file = root && toRepoPath(root, target);
if (!file) allow();

let steps;
try {
  steps = loadSteps(root);
} catch (error) {
  if (root !== projectRoot) allow();
  block(`docs/plan/steps.json cannot be read (${error.message}). Restore it before editing.`);
}

const reason = refuseEdit(root, currentBranch(root), file, steps);
if (reason) block(reason);

allow();
