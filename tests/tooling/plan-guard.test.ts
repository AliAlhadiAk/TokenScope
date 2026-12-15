import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type Step = { id: string; slug: string; dependsOn: string[]; owns: string[]; status: string };

const PROJECT = path.resolve(import.meta.dirname, "../..");
const PLAN = "docs/plan/steps.json";
const SECTIONS = ["Goal", "Contracts", "Tasks", "Tests", "Done when", "Out of scope"];

const steps = (JSON.parse(readFileSync(path.join(PROJECT, PLAN), "utf8")) as { steps: Step[] }).steps;

describe("the build plan", () => {
  it.each(steps.map((step) => [`${step.id}-${step.slug}`]))("has a complete plan for step %s", (name) => {
    const text = readFileSync(path.join(PROJECT, `docs/plan/${name}.md`), "utf8");

    const missing = SECTIONS.filter((section) => !text.includes(`\n## ${section}\n`));

    expect(missing).toEqual([]);
  });

  it("only depends on earlier steps", () => {
    const backwards = steps.flatMap((step) => step.dependsOn.filter((id) => id >= step.id));

    expect(backwards).toEqual([]);
  });

  it("never lets two steps that can run in parallel own the same files", () => {
    const base = (glob: string): string => glob.replace(/\*.*$/, "");
    const overlaps = (a: string, b: string): boolean => {
      if (!a.includes("*") && !b.includes("*")) return a === b;
      return base(a).startsWith(base(b)) || base(b).startsWith(base(a));
    };
    const reaches = (from: Step, id: string): boolean =>
      from.dependsOn.some((next) => next === id || steps.some((step) => step.id === next && reaches(step, id)));

    const conflicts = steps.flatMap((a) =>
      steps
        .filter((b) => a.id < b.id && !reaches(b, a.id))
        .filter((b) => a.owns.some((x) => b.owns.some((y) => overlaps(x, y))))
        .map((b) => `${a.id}/${b.id}`),
    );

    expect(conflicts).toEqual([]);
  });
});

describe("plan enforcement", () => {
  let repo: string;

  const git = (...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=test", "-c", "user.email=test@example.com", ...args], {
      cwd: repo,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });

  const write = (file: string, text: string): void => {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    writeFileSync(path.join(repo, file), text);
  };

  const runHook = (name: string, input: object): { status: number | null; stderr: string } =>
    spawnSync(process.execPath, [path.join(repo, `.claude/hooks/${name}.mjs`)], {
      cwd: repo,
      input: JSON.stringify(input),
      encoding: "utf8",
      env: { ...process.env, CLAUDE_PROJECT_DIR: repo },
    });

  const edit = (file: string): number | null =>
    runHook("guard-plan", { tool_input: { file_path: path.join(repo, file) } }).status;

  beforeAll(() => {
    repo = mkdtempSync(path.join(tmpdir(), "tokenscope-plan-"));
    cpSync(path.join(PROJECT, ".claude/hooks"), path.join(repo, ".claude/hooks"), { recursive: true });
    write("scripts/step.mjs", readFileSync(path.join(PROJECT, "scripts/step.mjs"), "utf8"));
    const plan = [
      { id: "01", slug: "a", dependsOn: [], owns: ["src/a/**"], verify: [], status: "done" },
      { id: "02", slug: "b", dependsOn: ["01"], owns: ["src/b/**"], verify: [], status: "todo" },
      { id: "03", slug: "c", dependsOn: ["02"], owns: ["src/c/**"], verify: [], status: "todo" },
      { id: "04", slug: "d", dependsOn: [], owns: ["src/d/**"], verify: [], status: "todo" },
    ];
    write(PLAN, JSON.stringify({ steps: plan }, null, 2));
    for (const name of ["01-a", "02-b", "03-c"]) {
      write(`docs/plan/${name}.md`, SECTIONS.map((section) => `\n## ${section}\n`).join(""));
    }
    git("init", "-b", "main");
    git("add", ".");
    git("commit", "-m", "base");
    for (const branch of ["step/02-b", "step/03-c", "step/04-d", "step/99-x", "fix/a"]) git("branch", branch);
  });

  afterAll(() => {
    if (repo && existsSync(repo)) rmSync(repo, { recursive: true, force: true });
  });

  it.each([
    ["main", "src/b/x.ts", 2, "application code on main"],
    ["main", "docs/notes.md", 0, "docs on main"],
    ["main", "eslint.config.mjs", 0, "lint config on main"],
    ["step/02-b", "src/b/deep/new/x.ts", 0, "an owned file"],
    ["step/02-b", "src/a/x.ts", 2, "another step's file"],
    ["step/02-b", "docs/ARCHITECTURE.md", 0, "docs on a step branch"],
    ["step/02-b", "eslint.config.mjs", 2, "lint config on a step branch"],
    ["step/02-b", PLAN, 2, "the plan on a step branch"],
    ["step/03-c", "src/c/x.ts", 2, "a step with unfinished dependencies"],
    ["step/04-d", "src/d/x.ts", 2, "a step without a written plan"],
    ["step/99-x", "src/b/x.ts", 2, "an unknown step"],
    ["fix/a", "src/a/x.ts", 0, "a fix to a finished step"],
    ["fix/a", "src/b/x.ts", 2, "a fix to an unfinished step"],
  ])("on %s, editing %s exits %i (%s)", (branch, file, expected) => {
    git("switch", branch);

    expect(edit(file)).toBe(expected);
  });

  it("reports files that were changed outside the step without the edit tools", () => {
    git("switch", "step/02-b");
    write("src/a/sneaky.ts", "export {};\n");

    const result = spawnSync(process.execPath, ["scripts/step.mjs", "check"], { cwd: repo, encoding: "utf8" });
    rmSync(path.join(repo, "src/a"), { recursive: true });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("src/a/sneaky.ts is not owned by step 02");
  });

  it("stops a builder whose step does not verify, but only once", () => {
    git("switch", "step/02-b");

    const first = runHook("gate-step", { cwd: repo });
    const second = runHook("gate-step", { cwd: repo, stop_hook_active: true });

    expect(first.status).toBe(2);
    expect(first.stderr).toContain("step verification failed");
    expect(second.status).toBe(0);
  });
});
