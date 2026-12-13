import { describe, expect, it } from "vitest";
import { buildModuleGraph, isTestFile, type Snapshot } from "@code-compass/core";
import { fakePlugin } from "./helpers.js";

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

  it("sums computed dynamic imports into the stats", () => {
    const withComputed: typeof fakePlugin = { ...fakePlugin, extract: (f, s) => ({ ...fakePlugin.extract(f, s), computedImports: 2 }) };
    expect(buildModuleGraph(snap({ "a.src": "", "b.src": "" }), [withComputed]).stats.computed).toBe(4);
    expect(buildModuleGraph(snap({ "a.src": "" }), [fakePlugin]).stats.computed).toBe(0);
  });

  it("resolves per file, so files in one directory may resolve the same specifier differently", () => {
    const perFile: typeof fakePlugin = {
      ...fakePlugin,
      createResolver: () => (from) => ({ kind: "internal", path: from === "d/a.src" ? "x.src" : "y.src" }),
    };
    const g = buildModuleGraph(snap({ "d/a.src": "import ./q", "d/b.src": "import ./q", "x.src": "", "y.src": "" }), [perFile]);
    expect(g.edges.map((e) => `${e.from}>${e.to}`)).toEqual(["d/a.src>x.src", "d/b.src>y.src"]);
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
