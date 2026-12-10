import type { LanguagePlugin } from "@code-compass/core";
import { extractJs } from "./extract.js";
import { createJsResolver } from "./resolve.js";

export { extractJs } from "./extract.js";
export { createJsResolver, externalName } from "./resolve.js";

/** JavaScript and TypeScript: oxc-parser for facts, oxc-resolver for module resolution. */
export const jsPlugin: LanguagePlugin = {
  id: "js",
  version: "1",
  matches: (file) => /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(file) && !/\.d\.[cm]?ts$/.test(file),
  extract: extractJs,
  createResolver: createJsResolver,
};
