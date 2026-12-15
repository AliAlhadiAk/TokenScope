// PreToolUse (Edit|Write|MultiEdit): keep secrets out of the repo.
import { readInput, block, allow, norm, incomingText } from './lib.mjs';

const input = await readInput();
const filePath = norm(input.tool_input?.file_path);
if (!filePath) allow();

const base = filePath.split('/').pop() ?? '';

// .env files hold credentials. Only .env.example (placeholders) may be edited.
if (/^\.env(\..+)?$/.test(base) && base !== '.env.example') {
  block(
    `refusing to edit ${base}. Credentials live in an uncommitted .env that you do not touch. ` +
      `Add placeholders to .env.example instead.`,
  );
}

if (/\.(pem|key|p12|pfx)$/i.test(base)) {
  block(`refusing to write key material (${base}).`);
}

// Inline credentials in source code: postgres://user:password@host
const isSource = /(^|\/)src\//.test(filePath);
const text = incomingText(input.tool_input);
if (isSource && /postgres(?:ql)?:\/\/[^:/\s'"`]+:[^@\s'"`]+@/i.test(text)) {
  block(
    `connection string with an inline password in ${filePath}. ` +
      `Read it from the environment (DATABASE_URL, through src/server/env.ts) instead.`,
  );
}

allow();
