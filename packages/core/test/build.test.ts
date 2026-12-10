import { describe, expect, it } from "vitest";
import { buildModuleGraph, isTestFile, type LanguagePlugin, type Snapshot } from "@code-compass/core";

/** Files hold lines like `import ./b` or `import type ./b`; the resolver understands ./name, pkg:name and asset:name. */
const fakePlugin: LanguagePlugin = {
  id: "fake",
  version: "1",
  matches: (f) => f.endsWith(".src"),
  extract(_file, source) {
    const imports = source.split("\n").flatMap((line, i) => {
      const m = /^import (type )?(\S+)$/.exec(line);
      return m ? [{ specifier: m[2]!, kind: "static" as const, names: ["x"], typeOnly: !!m[1], span: { line: i + 1, column: 1, text: line } }] : [];
    });
    return { imports, reexports: [], exports: [], parseErrors: source.includes("!!") ? ["unexpected !!"] : [] };
  },
  createResolver: (ctx) => (_from, spec) => {
    if (spec.startsWith("pkg:")) return { kind: "external", name: spec.slice(4) };
    if (spec.startsWith("asset:")) return { kind: "asset", path: spec.slice(6) };
    const file = `${spec.slice(2)}.src`;
    return ctx.files.has(file) ? { kind: "internal", path: file } : { kind: "unresolved", reason: "no such file" };
  },
};

const snap = (files: Record<string, string>): Snapshot => ({
  label: "test",
  root: "/nonexistent",
  commit: null,
  files: Object.keys(files).sort(),
  read: (f) => files[f] ?? null,
});

describe("buildModuleGraph", () => {
  it("keeps one edge per module pair, with the first statement as evidence", () => {
    const g = buildModuleGraph(snap({ "a.src": "import type ./b\nimport ./b", "b.src": "" }), [fakePlugin]);
    expect(g.edges).toEqual([{ from: "a.src", to: "b.src", kind: "static", specifier: "./b", typeOnly: false, span: { line: 1, column: 1, text: "import type ./b" } }]);
  });

  it("is type-only only when every import of the pair is type-only", () => {
    const g = buildModuleGraph(snap({ "a.src": "import type ./b\nimport type ./b", "b.src": "" }), [fakePlugin]);
    expect(g.edges[0]!.typeOnly).toBe(true);
  });

  it("collects externals and unresolved imports, and ignores assets and self-imports", () => {
    const g = buildModuleGraph(snap({ "a.src": "import pkg:react\nimport ./missing\nimport asset:x.css\nimport ./a" }), [fakePlugin]);
    expect(g.edges).toEqual([]);
    expect(g.externals).toEqual([{ from: "a.src", name: "react", span: { line: 1, column: 1, text: "import pkg:react" } }]);
    expect(g.unresolved).toEqual([{ from: "a.src", specifier: "./missing", reason: "no such file", span: { line: 2, column: 1, text: "import ./missing" } }]);
  });

  it("analyses only files a plugin matches, in sorted order, and records parse errors", () => {
    const g = buildModuleGraph(snap({ "z.src": "!!", "a.src": "import ./z", "README.md": "import ./a" }), [fakePlugin]);
    expect(g.modules).toEqual(["a.src", "z.src"]);
    expect(g.parseErrors).toEqual([{ file: "z.src", messages: ["unexpected !!"] }]);
    expect(g.stats).toMatchObject({ modules: 2, imports: 1, internal: 1, external: 0, unresolved: 0 });
  });
});

describe("isTestFile", () => {
  it("recognises common test file and folder conventions", () => {
    for (const f of ["src/a.test.ts", "src/a.spec.tsx", "test/hooks.ts", "packages/x/__tests__/y.js", "tests/unit/a.py", "pkg/test_mod.py", "pkg/mod_test.py", "pkg/x_test.go"])
      expect(isTestFile(f), f).toBe(true);
    for (const f of ["src/testing.ts", "src/contest/a.ts", "packages/testing/index.ts"]) expect(isTestFile(f), f).toBe(false);
  });
});
