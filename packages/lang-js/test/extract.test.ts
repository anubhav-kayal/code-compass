import { describe, expect, it } from "vitest";
import { extractJs } from "@code-compass/lang-js";

const imp = (src: string, file = "a.ts") => extractJs(file, src).imports;

describe("extractJs imports", () => {
  it("records named, default and namespace imports with their names", () => {
    const [a, b] = imp(`import { a, b as c } from "./x";\nimport d, * as ns from './y';`);
    expect(a).toMatchObject({ specifier: "./x", kind: "static", names: ["a", "b"], typeOnly: false });
    expect(b).toMatchObject({ specifier: "./y", names: "*" });
  });

  it("marks an import type-only only when every binding is a type", () => {
    const [allTypes, mixed, inline] = imp(`import type { T } from './t';\nimport { type U, v } from './u';\nimport { type W } from './w';`);
    expect(allTypes!.typeOnly).toBe(true);
    expect(mixed!.typeOnly).toBe(false);
    expect(inline!.typeOnly).toBe(true);
  });

  it("records side-effect, dynamic and require imports", () => {
    const facts = imp(`import './polyfill';\nconst l = () => import('./lazy');\nconst c = require("./cjs");\nrequire(name);\nimport(\`./x/\${y}\`);`, "a.js");
    expect(facts.map((f) => [f.kind, f.specifier, f.names])).toEqual([
      ["side-effect", "./polyfill", []],
      ["dynamic", "./lazy", null],
      ["require", "./cjs", null],
    ]);
  });

  it("records TypeScript import-equals requires, type-only only for `import type`", () => {
    const facts = imp(`import a = require("./a");\nexport import b = require("./b");\nimport type c = require("./c");`);
    expect(facts.map((f) => [f.kind, f.specifier, f.names, f.typeOnly])).toEqual([
      ["require", "./a", null, false],
      ["require", "./b", null, false],
      ["require", "./c", null, true],
    ]);
  });

  it("counts dynamic imports whose argument is not a static string", () => {
    const facts = extractJs("a.ts", "import(`./locales/${l}.js`);\nimport(name);\nimport('./ok');");
    expect(facts.computedImports).toBe(2);
    expect(facts.imports.map((f) => f.specifier)).toEqual(["./ok"]);
    expect(extractJs("a.ts", "import('./ok');").computedImports).toBeUndefined();
  });

  it("lists names imported with an inline type modifier", () => {
    const [mixed, plain, allType] = imp(`import { type A, b } from "./x";\nimport { c } from "./y";\nimport { type D } from "./z";`);
    expect(mixed!.typeNames).toEqual(["A"]);
    expect(plain!.typeNames).toBeUndefined();
    expect(allType!.typeOnly).toBe(true);
    expect(allType!.typeNames).toBeUndefined();
  });

  it("gives the line and column of each statement, after non-ASCII text, with the statement text", () => {
    const src = `// ünïcødé 🧭\n\nimport {\n  a,\n  b,\n} from "./multi";\n  const z = require('./r');`;
    const [multi, req] = imp(src);
    expect(multi!.span).toEqual({ line: 3, column: 1, text: `import { a, b, } from "./multi";` });
    expect(req!.span).toMatchObject({ line: 7, column: 13 });
  });
});

describe("extractJs exports", () => {
  it("separates re-exports from the file's own exports", () => {
    const facts = extractJs("index.ts", [
      `export { a, b as c } from './m';`,
      `export * from './n';`,
      `export * as ns from './o';`,
      `export type { T } from './t';`,
      `import q from './q'; export { q };`,
      `export const k = 1; export default function f() {}`,
      `const local = 2; export { local as renamed };`,
    ].join("\n"));
    expect(facts.reexports.map((r) => [r.specifier, r.names, r.typeOnly])).toEqual([
      ["./m", [{ imported: "a", exported: "a" }, { imported: "b", exported: "c" }], false],
      ["./n", "*", false],
      ["./o", [{ imported: "*", exported: "ns" }], false],
      ["./t", [{ imported: "T", exported: "T" }], true],
      ["./q", [{ imported: "default", exported: "q" }], false], // an imported binding exported again
    ]);
    expect(facts.exports.sort()).toEqual(["default", "k", "renamed"]);
    expect(facts.imports.filter((i) => i.kind === "reexport").map((i) => i.specifier)).toEqual(["./m", "./n", "./o", "./t"]);
  });
});

describe("extractJs errors", () => {
  it("reports parse errors and keeps the imports it could read", () => {
    const facts = extractJs("a.ts", `import { ok } from './ok';\nimport { from './broken'`);
    expect(facts.parseErrors.length).toBeGreaterThan(0);
    expect(facts.imports.map((i) => i.specifier)).toContain("./ok");
  });
});
