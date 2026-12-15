// PreToolUse (Bash): block destructive or exposure-widening shell commands.
import { readInput, block, allow } from './lib.mjs';

const input = await readInput();
const cmd = String(input.tool_input?.command ?? '');
if (!cmd) allow();

const rules = [
  {
    test: /docker\s+compose\b[^\n|;&]*\bdown\b[^\n|;&]*(?:\s-v\b|--volumes)/i,
    why: 'removes the database volume (all usage data). Use `docker compose stop`.',
  },
  {
    test: /docker\s+(?:volume\s+(?:rm|prune)|system\s+prune[^\n|;&]*--volumes)/i,
    why: 'deletes Docker volumes, which may hold the usage database.',
  },
  {
    test: /\b(?:drop\s+(?:database|table|schema|materialized\s+view)|truncate\s+(?:table\s+)?\w+)/i,
    why: 'destructive SQL. Write a migration with a backup note instead.',
  },
  {
    test: /git\s+push\b[^\n|;&]*(?:--force\b|--force-with-lease\b|\s-f\b)/i,
    why: 'force-push. Ask the user first.',
  },
  {
    // Never modify the user's Claude session files.
    test: /(?:\brm\b|\bmv\b|\bdel\b|\brmdir\b|Remove-Item|Move-Item|Set-Content|Clear-Content|\bsed\s+-i|\btruncate\b|>>?)[^\n|;&]*\.claude[\\/]+projects/i,
    why: 'modifies ~/.claude/projects. Source session files are read-only.',
  },
  {
    // Publishing a port without the loopback prefix exposes an unauthenticated API.
    test: /(?:^|\s)(?:-p|--publish)[\s=]+["']?(?!127\.0\.0\.1:|\[::1\]:|localhost:)(?:\d{2,5}|[\d.]+):\d{2,5}\b/,
    why: 'publishes a port on all interfaces. Use 127.0.0.1:HOST:CONTAINER.',
  },
  {
    test: /(?:HOSTNAME|HOST)=["']?(?:0\.0\.0\.0|::)\b|(?:\s-H|--hostname)[\s=]+["']?(?:0\.0\.0\.0|::)\b/,
    why: 'binds all interfaces. TokenScope has no authentication; keep 127.0.0.1.',
  },
  {
    // Watch mode never exits and hangs the session. Allowed forms: `vitest run`, `--run`, `--watch=false`.
    test: /(?:\bnpx\s+|\bpnpm\s+(?:exec|dlx)\s+|\bbunx\s+|\byarn\s+)vitest\b(?![^\n|;&]*(?:\brun\b|--run\b|--watch(?:=|\s+)false\b|\bbench\b|--help\b|--version\b|\blist\b))/i,
    why: 'bare vitest starts watch mode and never exits. Use `npx vitest run [file]`.',
  },
  {
    // Reading secrets through the shell bypasses the Read deny rules.
    test: /\b(?:cat|type|less|more|head|tail|Get-Content|gc|bat)\b[^\n|;&]*\s["']?(?:\.\/)?\.env(?!\.example)(?:\.\w+)?["']?(?:\s|$)/i,
    why: 'reads a .env file. Credentials stay out of the conversation.',
  },
];

for (const rule of rules) {
  if (rule.test.test(cmd)) block(`blocked command: ${rule.why}`);
}

allow();
