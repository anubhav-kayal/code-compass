import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (pkg: string) => fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    // Tests run against the TypeScript sources of sibling packages, not their build output.
    alias: {
      "@code-compass/core": src("core"),
      "@code-compass/lang-js": src("lang-js"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    // macOS writes "._*" AppleDouble files next to every file on exFAT volumes; they are not tests.
    exclude: ["**/node_modules/**", "**/._*"],
    testTimeout: 20_000,
    setupFiles: ["./vitest.setup.ts"],
  },
});
