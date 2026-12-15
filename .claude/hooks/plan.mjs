// Build-plan logic shared by the edit guard, the stop gate, and scripts/step.mjs.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';

export const PLAN_SECTIONS = ['Goal', 'Contracts', 'Tasks', 'Tests', 'Done when', 'Out of scope'];

// Files that enforce the plan. A step may not change the rules it is judged by.
const CONTROL_FILES = [
  '.claude/hooks/**',
  '.claude/agents/**',
  '.claude/commands/**',
  '.claude/settings.json',
  'docs/plan/**',
  'eslint.config.mjs',
  'tsconfig.json',
  'scripts/step.mjs',
  'tests/tooling/**',
];

// Documentation and local configuration any step may update.
const FREE_FILES = ['docs/**', '.claude/**', '*.md', '.env.example', '.gitignore', '.gitattributes'];

const matches = (file, globs) => globs.some((glob) => path.posix.matchesGlob(file, glob));

export function git(cwd, ...args) {
  // stderr is dropped: callers treat a failing git command as "no answer".
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trimEnd();
}

/** Root of the checkout (or worktree) that contains `target`, which may not exist yet. */
export function findRoot(target) {
  let dir = path.resolve(target);
  while (!existsSync(dir)) dir = path.dirname(dir);
  if (!statSync(dir).isDirectory()) dir = path.dirname(dir);
  try {
    return git(dir, 'rev-parse', '--show-toplevel');
  } catch {
    return null;
  }
}

export function currentBranch(root) {
  try {
    return git(root, 'symbolic-ref', '--short', 'HEAD');
  } catch {
    return '';
  }
}

export function loadSteps(root) {
  return JSON.parse(readFileSync(path.join(root, 'docs/plan/steps.json'), 'utf8')).steps;
}

export const branchOf = (step) => `step/${step.id}-${step.slug}`;
export const planFile = (step) => `docs/plan/${step.id}-${step.slug}.md`;

export function openDependencies(step, steps) {
  return step.dependsOn.filter((id) => steps.find((other) => other.id === id)?.status !== 'done');
}

/** Why this step cannot be worked on yet, or null. */
export function notReady(root, step, steps) {
  const open = openDependencies(step, steps);
  if (open.length > 0) return `step ${step.id} depends on unfinished step(s) ${open.join(', ')}.`;
  const file = path.join(root, planFile(step));
  if (!existsSync(file)) return `step ${step.id} has no plan. Write ${planFile(step)} on main first.`;
  const text = readFileSync(file, 'utf8');
  const missing = PLAN_SECTIONS.filter((section) => !text.includes(`\n## ${section}\n`));
  return missing.length > 0 ? `${planFile(step)} is missing section(s): ${missing.join(', ')}.` : null;
}

/** Why `file` (relative, forward slashes) may not change on `branch`, or null if it may. */
export function refuseEdit(root, branch, file, steps) {
  const isStep = branch.startsWith('step/');
  const isFix = branch.startsWith('fix/');

  if (matches(file, CONTROL_FILES)) {
    return isStep || isFix ? `${file} defines the rules. Change it on main, with the user, not on ${branch}.` : null;
  }
  if (matches(file, FREE_FILES)) return null;

  if (isStep) {
    const step = steps.find((candidate) => branchOf(candidate) === branch);
    if (!step) return `${branch} is not a step in docs/plan/steps.json.`;
    const reason = notReady(root, step, steps);
    if (reason) return reason;
    return matches(file, step.owns) ? null : `${file} is not owned by step ${step.id}. It owns: ${step.owns.join(', ')}.`;
  }

  const finished = steps.filter((step) => step.status === 'done');
  if (finished.length === steps.length) return null;
  if (isFix) {
    return finished.some((step) => matches(file, step.owns)) ? null : `${file} does not belong to a finished step.`;
  }
  return `${file} is built by a plan step, and the current branch is "${branch || 'detached'}". Use /build-step, or switch to the step's branch.`;
}

/** Relative path inside the repository, or null when `file` is outside `root`. */
export function toRepoPath(root, file) {
  let existing = path.resolve(file);
  const tail = [];
  while (!existsSync(existing)) {
    tail.unshift(path.basename(existing));
    existing = path.dirname(existing);
  }
  const relative = path.relative(realpathSync.native(root), path.join(realpathSync.native(existing), ...tail));
  return relative.startsWith('..') || path.isAbsolute(relative) ? null : relative.replaceAll('\\', '/');
}

/** Committed, staged, unstaged, and untracked files that differ from main. */
export function changedFiles(root) {
  const lines = [
    git(root, 'diff', '--name-only', '--no-renames', 'main...HEAD'),
    git(root, 'diff', '--name-only', '--no-renames', 'HEAD'),
    git(root, 'ls-files', '--others', '--exclude-standard'),
  ];
  return [...new Set(lines.join('\n').split('\n').filter(Boolean))];
}

export function describePlan(root) {
  const steps = loadSteps(root);
  const branch = currentBranch(root);
  const active = steps.find((step) => branchOf(step) === branch);
  if (active) return `Build plan: you are on step ${active.id} (${active.title}). Follow ${planFile(active)}.`;
  if (steps.every((step) => step.status === 'done')) return 'Build plan: every step is done.';
  const ready = steps.filter((step) => step.status !== 'done' && openDependencies(step, steps).length === 0);
  return (
    `Build plan: docs/plan/README.md. Ready to build: ${ready.map((step) => `${step.id} ${step.slug}`).join(', ')}. ` +
    'Application code is written on step branches only; /build-step starts one.'
  );
}
