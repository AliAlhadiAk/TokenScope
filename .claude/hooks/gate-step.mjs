// SubagentStop (step-builder): a builder may not report success while its step fails verification.
import { spawnSync } from 'node:child_process';
import { readInput, block, allow } from './lib.mjs';
import { currentBranch, findRoot } from './plan.mjs';

const OUTPUT_TAIL = 4000;

const input = await readInput();
// One retry only: a builder that is truly blocked must be able to stop and say so.
if (input.stop_hook_active) allow();

const root = findRoot(input.cwd ?? process.cwd());
if (!root || !currentBranch(root).startsWith('step/')) {
  block(
    'this checkout is not on a step branch, so the step could not be verified here. ' +
      'Run `pnpm step verify` in your worktree and include its final line in your report, or say what blocked you.',
  );
}

const result = spawnSync(process.execPath, ['scripts/step.mjs', 'verify'], { cwd: root, encoding: 'utf8' });
if (result.status !== 0) {
  const output = `${result.stdout}${result.stderr}`.slice(-OUTPUT_TAIL);
  block(`step verification failed. Fix it, or report exactly what is blocked.\n${output}`);
}

allow();
