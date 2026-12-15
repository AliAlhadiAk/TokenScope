import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import tseslint from "typescript-eslint";

const TS_FILES = ["src/**/*.{ts,tsx}", "tests/**/*.ts", "*.config.{ts,mts}"];
const TEST_FILES = ["**/*.test.{ts,tsx}", "tests/**/*.ts"];

// A later `no-restricted-syntax` or `no-restricted-imports` entry replaces an earlier one
// instead of merging with it, so each scope below lists every group that applies to it.

const COST = "/(cost|microdollars)/i";

const costIsNullable = ["[right.value=0]", "[right.bigint='0']"].flatMap((zero) =>
  [`[left.name=${COST}]`, `[left.property.name=${COST}]`].map((left) => ({
    selector: `LogicalExpression[operator=/^(\\?\\?|\\|\\|)$/]${zero}${left}`,
    message: "Unknown cost is NULL (unpriced), never 0. Keep it nullable (invariant 2).",
  })),
);

const staticSql = [
  "CallExpression[callee.property.name='query'] > TemplateLiteral[expressions.length>0]",
  "CallExpression[callee.property.name='query'] > BinaryExpression[operator='+']",
  "CallExpression[callee.property.name='query'] > ObjectExpression > Property[key.name='text'] > TemplateLiteral[expressions.length>0]",
].map((selector) => ({
  selector,
  message: "SQL is static text with $1 parameters. Choose between fixed statements for dynamic identifiers (invariant 9).",
}));

const envOnlyInEnvModule = {
  selector:
    "MemberExpression[object.object.name='process'][object.property.name='env']:not([property.name=/^(NODE_ENV|NEXT_RUNTIME)$/])",
  message: "Read configuration from src/server/env.ts, which validates it once at startup.",
};

const oneSourceList = {
  selector: "CallExpression[callee.object.name='z'][callee.property.name='enum'] Literal[value='claude-local']",
  message: "Use sourceSchema from @/lib/contracts instead of repeating the source list.",
};

const noFocusedTests = {
  selector: "MemberExpression[object.name=/^(it|test|describe)$/][property.name=/^(only|skip|todo)$/]",
  message: "Do not commit focused, skipped, or placeholder tests.",
};

const requireRouteExport = (name, value) => ({
  selector: `Program:not(:has(ExportNamedDeclaration VariableDeclarator[id.name='${name}'][init.value='${value}']))`,
  message: `Route handlers must export const ${name} = "${value}".`,
});

const parserAllowlist = {
  selector: "ObjectExpression > SpreadElement",
  message: "Parsers copy named fields from the allowlist. Spreading a record can persist private data (invariant 4).",
};

const readOnlySourceFiles = {
  selector:
    "CallExpression[callee.property.name=/^(writeFile|appendFile|unlink|rm|rmdir|rename|truncate|createWriteStream|copyFile|chmod|utimes)(Sync)?$/]",
  message: "Ingestion never modifies files (invariant 7).",
};

const requireServerOnly = {
  selector: "Program:not(:has(ImportDeclaration[source.value='server-only']))",
  message: "Start server modules with import \"server-only\" so a client import fails the build.",
};

const baseSyntax = [...costIsNullable, ...staticSql, envOnlyInEnvModule, oneSourceList];

const deepRelative = { group: ["../../*"], message: "Use the @/ alias." };
const driverOutsideDb = {
  group: ["pg", "pg-copy-streams"],
  message: "Only src/server/db talks to the driver. Call a function from there.",
};
const serverFromClient = {
  group: ["@/server/*", "@/server/**", "server-only"],
  allowTypeImports: true,
  message: "Shared and component code cannot import server modules. Pass data as props.",
};
const writersFromReaders = {
  group: ["@/server/ingestion/**", "@/server/db/writer/**", "@/server/db/migrate*"],
  message: "Read surfaces cannot reach write code (invariant 5).",
};

const restrictSyntax = (...groups) => ["error", ...groups.flat()];
const restrictImports = (...patterns) => ["error", { patterns }];

const eslintConfig = defineConfig([
  ...nextVitals,
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts", ".claude/worktrees/**"]),
  {
    // Exceptions are made here, in review, rather than with inline comments.
    linterOptions: { noInlineConfig: true, reportUnusedDisableDirectives: "error" },
  },
  {
    files: TS_FILES,
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      "@typescript-eslint/consistent-type-definitions": ["error", "type"],
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      eqeqeq: "error",
      "no-console": "error",
      "no-empty": "error",
      "max-depth": ["error", 3],
      "max-lines": ["error", { max: 300, skipBlankLines: true, skipComments: true }],
      "no-restricted-syntax": restrictSyntax(baseSyntax),
      "no-restricted-imports": restrictImports(deepRelative, driverOutsideDb),
    },
  },
  {
    files: ["src/**/*.ts"],
    ignores: TEST_FILES,
    rules: {
      "@typescript-eslint/explicit-module-boundary-types": "error",
      "max-lines-per-function": ["error", { max: 60, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ["src/**/*.tsx"],
    ignores: [...TEST_FILES, "src/components/ui/**"],
    rules: {
      "react/no-danger": "error",
      "max-lines-per-function": ["error", { max: 150, skipBlankLines: true, skipComments: true }],
    },
  },
  {
    files: ["src/components/**", "src/lib/**"],
    rules: { "no-restricted-imports": restrictImports(deepRelative, driverOutsideDb, serverFromClient) },
  },
  {
    // page.tsx and layout.tsx are server components by default, so they may import server code.
    // Any other component file under src/app can be a client component; the build backs this up.
    files: ["src/app/**/*.tsx"],
    ignores: [...TEST_FILES, "src/app/**/page.tsx", "src/app/**/layout.tsx"],
    rules: { "no-restricted-imports": restrictImports(deepRelative, driverOutsideDb, serverFromClient) },
  },
  {
    files: ["src/server/**/*.ts"],
    ignores: TEST_FILES,
    rules: {
      "no-restricted-syntax": restrictSyntax(baseSyntax, requireServerOnly),
      "no-restricted-globals": [
        "error",
        { name: "fetch", message: "The server makes no outbound requests. Rates are edited by hand (invariant 2)." },
      ],
    },
  },
  {
    files: ["src/server/db/**/*.ts"],
    rules: { "no-restricted-imports": restrictImports(deepRelative) },
  },
  {
    files: ["src/server/db/queries/**/*.ts"],
    rules: { "no-restricted-imports": restrictImports(deepRelative, writersFromReaders) },
  },
  {
    files: ["src/server/mcp/**/*.ts", "src/app/mcp/**/*.ts"],
    rules: { "no-restricted-imports": restrictImports(deepRelative, driverOutsideDb, writersFromReaders) },
  },
  {
    files: ["src/server/ingestion/**/*.ts"],
    ignores: TEST_FILES,
    rules: { "no-restricted-syntax": restrictSyntax(baseSyntax, requireServerOnly, readOnlySourceFiles) },
  },
  {
    files: ["src/server/ingestion/parsers/**/*.ts"],
    ignores: TEST_FILES,
    rules: {
      "no-restricted-syntax": restrictSyntax(baseSyntax, requireServerOnly, readOnlySourceFiles, parserAllowlist),
    },
  },
  {
    files: ["src/app/**/route.ts"],
    rules: {
      "no-restricted-syntax": restrictSyntax(
        baseSyntax,
        requireRouteExport("runtime", "nodejs"),
        requireRouteExport("dynamic", "force-dynamic"),
      ),
    },
  },
  {
    files: ["src/server/env.ts"],
    rules: { "no-restricted-syntax": restrictSyntax(costIsNullable, staticSql, oneSourceList, requireServerOnly) },
  },
  {
    files: ["src/server/log.ts"],
    rules: { "no-console": "off" },
  },
  {
    files: TEST_FILES,
    rules: {
      "max-lines": "off",
      "no-restricted-syntax": restrictSyntax(costIsNullable, noFocusedTests),
      "no-restricted-imports": restrictImports(deepRelative),
    },
  },
]);

export default eslintConfig;
