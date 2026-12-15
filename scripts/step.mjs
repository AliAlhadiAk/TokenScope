// Build-plan commands: pnpm step status | check | verify | done <id>
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  branchOf,
  changedFiles,
  currentBranch,
  findRoot,
  git,
  loadSteps,
  notReady,
  openDependencies,
  refuseEdit,
} from '../.claude/hooks/plan.mjs';

const root = findRoot(process.cwd());
const steps = loadSteps(root);
const branch = currentBranch(root);

function fail(message) {
  console.error(`step: ${message}`);
  process.exit(1);
}

function run(command) {
  console.log(`\n> ${command}`);
  if (spawnSync(command, { cwd: root, shell: true, stdio: 'inherit' }).status !== 0) fail(`failed: ${command}`);
}

function status() {
  for (const step of steps) {
    const open = openDependencies(step, steps);
    const state = step.status === 'done' ? 'done' : open.length > 0 ? `waits for ${open.join(', ')}` : 'ready';
    console.log(`${step.id}  ${step.slug.padEnd(11)} ${state.padEnd(22)} ${step.title}`);
  }
}

function check() {
  const step = steps.find((candidate) => branchOf(candidate) === branch);
  if (!step) fail(`"${branch}" is not a step branch.`);
  const reason = notReady(root, step, steps);
  if (reason) fail(reason);
  const files = changedFiles(root);
  const refusals = files.map((file) => refuseEdit(root, branch, file, steps)).filter(Boolean);
  if (refusals.length > 0) fail(`changes outside the step:\n  ${refusals.join('\n  ')}`);
  console.log(`step ${step.id}: ${files.length} changed file(s), all in scope.`);
  return step;
}

function verify() {
  const step = check();
  ['pnpm check', ...step.verify].forEach(run);
  console.log(`\nstep ${step.id}: verification passed.`);
}

function done(id) {
  const step = steps.find((candidate) => candidate.id === id);
  if (!step) fail(`unknown step "${id}".`);
  if (step.status === 'done') fail(`step ${id} is already done.`);
  if (branch !== 'main') fail('steps are marked done on main, after the merge.');
  const merge = git(root, 'log', '--merges', '--fixed-strings', `--grep=${branchOf(step)}`, '--format=%h', '-1');
  if (!merge) fail(`no merge commit for ${branchOf(step)} on main. Merge it with --no-ff first.`);
  ['pnpm check', ...step.verify].forEach(run);

  const file = path.join(root, 'docs/plan/steps.json');
  const text = readFileSync(file, 'utf8');
  const index = text.indexOf(`"id": "${id}"`);
  writeFileSync(file, text.slice(0, index) + text.slice(index).replace('"status": "todo"', '"status": "done"'));
  console.log(`\nstep ${id} marked done. Commit docs/plan/steps.json.`);
}

const [command, argument] = process.argv.slice(2);
const commands = { status, check, verify, done: () => done(argument) };
if (!commands[command]) fail('usage: pnpm step status | check | verify | done <id>');
commands[command]();
