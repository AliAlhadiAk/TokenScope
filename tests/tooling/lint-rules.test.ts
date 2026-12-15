import { ESLint } from "eslint";
import tseslint from "typescript-eslint";
import { describe, expect, it } from "vitest";

// Type-aware rules need files on disk, so these tests cover only the project-specific syntax and import rules.
const eslint = new ESLint({
  overrideConfig: [
    tseslint.configs.disableTypeChecked,
    { languageOptions: { parserOptions: { projectService: false } } },
  ],
});

const SERVER = 'import "server-only";\n';
const ROUTE = 'export const runtime = "nodejs";\nexport const dynamic = "force-dynamic";\n';

async function violations(filePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return (result?.messages ?? []).map((message) => message.ruleId ?? message.message);
}

describe("project lint rules", () => {
  it.each([
    ["cost defaulted with ??", "src/lib/a.ts", "export const f = (cost: number | null) => cost ?? 0;", "no-restricted-syntax"],
    ["bigint cost defaulted with ||", "src/lib/a.ts", "export const f = (r: { costMicrodollars: bigint | null }) => r.costMicrodollars || 0n;", "no-restricted-syntax"],
    ["interpolated SQL", "src/server/db/a.ts", `${SERVER}db.query(\`select \${x}\`);`, "no-restricted-syntax"],
    ["concatenated SQL", "src/server/db/a.ts", `${SERVER}db.query("select " + x);`, "no-restricted-syntax"],
    ["interpolated SQL in a query object", "src/server/db/a.ts", `${SERVER}db.query({ text: \`select \${x}\` });`, "no-restricted-syntax"],
    ["environment read outside env.ts", "src/server/a.ts", `${SERVER}export const a = process.env.DATABASE_URL;`, "no-restricted-syntax"],
    ["repeated source list", "src/lib/a.ts", 'export const s = z.enum(["live", "claude-local"]);', "no-restricted-syntax"],
    ["server module without server-only", "src/server/a.ts", "export const a = 1;", "no-restricted-syntax"],
    ["outbound fetch on the server", "src/server/pricing/a.ts", `${SERVER}void fetch("https://example.com");`, "no-restricted-globals"],
    ["file write in ingestion", "src/server/ingestion/a.ts", `${SERVER}fs.writeFileSync("a", "b");`, "no-restricted-syntax"],
    ["record spread in a parser", "src/server/ingestion/parsers/a.ts", `${SERVER}export const a = { ...record };`, "no-restricted-syntax"],
    ["driver import outside db", "src/server/mcp/a.ts", `${SERVER}import { Pool } from "pg";\nvoid Pool;`, "no-restricted-imports"],
    ["writer import in MCP", "src/server/mcp/a.ts", `${SERVER}import { w } from "@/server/db/writer/usage";\nvoid w;`, "no-restricted-imports"],
    ["writer import in queries", "src/server/db/queries/a.ts", `${SERVER}import { w } from "@/server/db/writer/usage";\nvoid w;`, "no-restricted-imports"],
    ["server import in a component", "src/components/A.tsx", 'import { a } from "@/server/db/pool";\nvoid a;', "no-restricted-imports"],
    ["deep relative import", "src/app/a/b/c/x.ts", 'import { a } from "../../../lib/a";\nvoid a;', "no-restricted-imports"],
    ["route without runtime exports", "src/app/api/a/route.ts", "export const GET = () => new Response();", "no-restricted-syntax"],
    ["focused test", "src/lib/a.test.ts", 'it.only("a", () => {});', "no-restricted-syntax"],
    ["console in application code", "src/lib/a.ts", 'console.log("a");', "no-console"],
    ["empty catch", "src/lib/a.ts", "try { a(); } catch {}", "no-empty"],
    ["raw HTML", "src/components/A.tsx", "export const A = () => <p dangerouslySetInnerHTML={{ __html: x }} />;", "react/no-danger"],
  ])("rejects %s", async (_name, filePath, code, rule) => {
    const found = await violations(filePath, code);

    expect(found).toContain(rule);
  });

  it("does not let an inline comment switch a rule off", async () => {
    const found = await violations("src/lib/a.ts", '// eslint-disable-next-line no-console\nconsole.log("a");');

    expect(found).toContain("no-console");
  });

  it.each([
    ["a complete route", "src/app/api/a/route.ts", `${ROUTE}export const GET = (): Response => new Response();`],
    ["parameterized SQL in db", "src/server/db/a.ts", `${SERVER}import { Pool } from "pg";\nvoid new Pool().query("select $1", [1]);`],
    ["a type-only server import in a component", "src/components/A.tsx", 'import type { A } from "@/server/a";\nexport type B = A;'],
    ["env access in env.ts", "src/server/env.ts", `${SERVER}export const a = process.env.DATABASE_URL;`],
    ["a token count defaulted to 0", "src/lib/a.ts", "export const f = (tokens: number | null): number => tokens ?? 0;"],
  ])("accepts %s", async (_name, filePath, code) => {
    const found = await violations(filePath, code);

    expect(found).toEqual([]);
  });
});
