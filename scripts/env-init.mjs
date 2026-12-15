// Run by a person: pnpm env:init. Creates .env from .env.example with a random database password.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const TARGET = ".env";
const TEMPLATE = ".env.example";
const PLACEHOLDER = "<set-a-local-password>";

if (existsSync(TARGET)) {
  console.error(`${TARGET} already exists; leaving it untouched. Delete it yourself to regenerate.`);
  process.exit(1);
}

const password = randomBytes(24).toString("hex");
const template = readFileSync(TEMPLATE, "utf8").replaceAll(PLACEHOLDER, password);
const url = `DATABASE_URL=postgresql://tokenscope:${password}@127.0.0.1:55432/tokenscope\n`;

writeFileSync(TARGET, `${template}\n# Host-side connection to the bundled database.\n${url}`, { flag: "wx", mode: 0o600 });
console.log(`Wrote ${TARGET} with a generated database password. Next: pnpm stack:up, then pnpm db:migrate.`);
