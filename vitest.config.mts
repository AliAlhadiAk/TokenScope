import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const require = createRequire(import.meta.url);

const shared = {
  plugins: [react()],
  resolve: {
    alias: {
      // The package throws outside a react-server build; its empty module is the supported stub.
      "server-only": join(dirname(require.resolve("server-only")), "empty.js"),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
};

export default defineConfig({
  test: {
    passWithNoTests: true,
    projects: [
      {
        ...shared,
        test: {
          name: "node",
          include: ["src/**/*.test.ts", "tests/tooling/**/*.test.ts"],
        },
      },
      {
        ...shared,
        test: {
          name: "jsdom",
          environment: "jsdom",
          include: ["src/**/*.test.tsx"],
        },
      },
    ],
  },
});
