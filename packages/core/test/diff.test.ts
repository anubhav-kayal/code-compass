import { describe, expect, it } from "vitest";
import { diffGraphs, type ModuleGraph } from "@code-compass/core";

/** "a>b" is a runtime edge, "a~>b" a type-only one; "a!ext" an external use, "a?./x" an unresolved import. */
function g(...facts: string[]): ModuleGraph {
  const modules = new Set<string>();
  const graph: ModuleGraph = {
    snapshot: { label: "t", commit: null }, modules: [], edges: [], externals: [], unresolved: [], parseErrors: [],
    stats: { modules: 0, imports: 0, internal: 0, external: 0, unresolved: 0, computed: 0, ms: 0 }, facts: new Map(),
  };
  const span = (text: string) => ({ line: 1, column: 1, text });
  for (const f of facts) {
    const [from, to] = f.split(/~>|>|!|\?/) as [string, string];
    modules.add(from);
    if (f.includes("!")) graph.externals.push({ from, name: to, span: span(f) });
    else if (f.includes("?")) graph.unresolved.push({ from, specifier: to, reason: "not found", span: span(f) });
    else {
      modules.add(to);
      graph.edges.push({ from, to, kind: "static", specifier: to, typeOnly: f.includes("~>"), span: span(f) });
    }
  }
  graph.modules = [...modules].sort();
  return graph;
}
const edge = (e: { from: string; to: string }) => `${e.from}>${e.to}`;

describe("diffGraphs edge delta", () => {
  it("separates production edges from test edges", () => {
    const d = diffGraphs(g("src/a/x.ts>src/a/y.ts"), g("src/a/y.ts>src/a/z.ts", "test/a.test.ts>src/a/z.ts"), { changed: [] });
    expect(d.added.map(edge)).toEqual(["src/a/y.ts>src/a/z.ts"]);
    expect(d.addedInTests).toBe(1);
    expect(d.removed.map(edge)).toEqual(["src/a/x.ts>src/a/y.ts"]);
  });
});

describe("diffGraphs cycles", () => {
  it("reports the shortest cycle an added runtime edge closes, labelled new", () => {
    const d = diffGraphs(g("a.ts>b.ts", "b.ts>c.ts"), g("a.ts>b.ts", "b.ts>c.ts", "c.ts>a.ts"), { changed: ["c.ts"] });
    expect(d.cycles).toEqual([{ edge: expect.objectContaining({ from: "c.ts", to: "a.ts" }), path: ["c.ts", "a.ts", "b.ts", "c.ts"], kind: "new", clusterSize: 0 }]);
  });

  it("labels a cycle through one existing cluster and new files as extending it, and ignores type-only edges", () => {
    const base = g("a.ts>b.ts", "b.ts>a.ts", "d.ts>a.ts");
    const d = diffGraphs(base, g("a.ts>b.ts", "b.ts>a.ts", "d.ts>a.ts", "b.ts>new.ts", "new.ts>a.ts", "a.ts~>d.ts"), { changed: [] });
    expect(d.cycles.map((c) => [edge(c.edge), c.kind, c.clusterSize])).toEqual([["b.ts>new.ts", "extends-existing", 2]]);
  });

  it("labels a cycle that pulls an existing acyclic module into a cluster as new", () => {
    const d = diffGraphs(g("a.ts>b.ts", "b.ts>a.ts", "b.ts>c.ts"), g("a.ts>b.ts", "b.ts>a.ts", "b.ts>c.ts", "c.ts>a.ts"), { changed: [] });
    expect(d.cycles.map((c) => c.kind)).toEqual(["new"]);
  });

  it("reports a cycle once even when several added edges close it", () => {
    const d = diffGraphs(g(), g("a.ts>b.ts", "b.ts>a.ts"), { changed: [] });
    expect(d.cycles).toHaveLength(1);
  });
});

describe("diffGraphs inferred layering", () => {
  const base = g("src/utils/body.ts>src/errors/E.ts", "src/core/k.ts>src/utils/body.ts", "test/x.test.ts>src/core/k.ts");
  it("flags a new folder edge whose reverse existed at the base, with the reverse edges as context", () => {
    const d = diffGraphs(base, g("src/utils/body.ts>src/errors/E.ts", "src/errors/F.ts>src/utils/is.ts"), { changed: [] });
    expect(d.reversals).toEqual([{ edge: expect.objectContaining({ from: "src/errors/F.ts" }), fromFolder: "src/errors", toFolder: "src/utils", reverseEdges: [expect.objectContaining({ from: "src/utils/body.ts" })] }]);
    expect(d.areaEdges).toEqual([]);
  });

  it("reports other new folder pairs as area edges, and folder pairs that disappeared", () => {
    const d = diffGraphs(base, g("src/utils/body.ts>src/errors/E.ts", "src/core/k.ts>src/errors/E.ts"), { changed: [] });
    expect(d.reversals).toEqual([]);
    expect(d.areaEdges.map((a) => `${a.fromFolder}>${a.toFolder}`)).toEqual(["src/core>src/errors"]);
    expect(d.removedAreas).toEqual([{ fromFolder: "src/core", toFolder: "src/utils" }]);
  });

  it("ignores test files, which may depend on anything", () => {
    const d = diffGraphs(base, g("src/utils/body.ts>src/errors/E.ts", "src/core/k.ts>src/utils/body.ts", "test/y.test.ts>src/errors/E.ts"), { changed: [] });
    expect([...d.reversals, ...d.areaEdges]).toEqual([]);
  });

  it("uses the requested folder depth", () => {
    const d = diffGraphs(base, g("src/utils/body.ts>src/errors/E.ts", "src/errors/F.ts>src/utils/is.ts"), { changed: [], depth: 1 });
    expect(d.reversals).toEqual([]);
  });
});

describe("diffGraphs other sections", () => {
  it("lists packages imported only at the head, with their first use, and packages no longer used", () => {
    const d = diffGraphs(g("a.ts!react", "a.ts!lodash"), g("a.ts!react", "b.ts!zod", "c.ts!zod"), { changed: [] });
    expect(d.externals.added).toEqual([{ name: "zod", uses: 2, testOnly: false, first: expect.objectContaining({ from: "b.ts" }) }]);
    expect(d.externals.removed).toEqual(["lodash"]);
  });

  it("marks packages used only from test files", () => {
    const d = diffGraphs(g(), g("test/a.test.ts!vitest", "src/b.ts!zod", "test/b.test.ts!zod", "test/c.test.ts!msw"), { changed: [] });
    expect(d.externals.added.map((x) => [x.name, x.testOnly])).toEqual([["msw", true], ["vitest", true], ["zod", false]]);
  });

  it("reports added edges into modules with high fan-in", () => {
    const hub = Array.from({ length: 30 }, (_, i) => `m${i}.ts>hub.ts`);
    const d = diffGraphs(g(...hub), g(...hub, "new.ts>hub.ts", "new.ts>m1.ts"), { changed: ["new.ts"] });
    expect(d.hubEdges.map((h) => [edge(h.edge), h.fanIn])).toEqual([["new.ts>hub.ts", 31]]);
  });

  it("treats Storybook files as non-production: no added or hub edges, and never an affected test", () => {
    const hub = Array.from({ length: 30 }, (_, i) => `m${i}.ts>hub.ts`);
    const story = "src/button.stories.tsx";
    const d = diffGraphs(g(...hub), g(...hub, `${story}>hub.ts`, `${story}!@storybook/react`), { changed: [story] });
    expect(d.added).toEqual([]);
    expect(d.addedInTests).toBe(1);
    expect(d.hubEdges).toEqual([]);
    expect(d.externals.added.map((x) => [x.name, x.testOnly])).toEqual([["@storybook/react", true]]);
    expect(d.affectedTests).toEqual([]);
  });

  it("finds tests within two import hops of changed modules, plus changed tests", () => {
    const head = g("test/a.test.ts>src/x.ts", "src/x.ts>src/y.ts", "test/far.test.ts>src/w.ts", "src/w.ts>src/x.ts", "test/b.test.ts>src/q.ts");
    const d = diffGraphs(g(), head, { changed: ["src/y.ts", "test/b.test.ts"] });
    expect(d.affectedTests).toEqual(["test/a.test.ts", "test/b.test.ts"]);
  });

  it("lists unresolved imports that are new at the head", () => {
    const d = diffGraphs(g("a.ts?./old"), g("a.ts?./old", "b.ts?./gone"), { changed: [] });
    expect(d.unresolved.map((u) => `${u.from} ${u.specifier}`)).toEqual(["b.ts ./gone"]);
  });

  it("says whether anything structural changed", () => {
    expect(diffGraphs(g("a.ts>b.ts"), g("a.ts>b.ts", "test/t.test.ts>a.ts"), { changed: [] }).structural).toBe(false);
    expect(diffGraphs(g("a.ts>b.ts"), g("b.ts>a.ts"), { changed: [] }).structural).toBe(true);
  });
});

describe("diffGraphs renames", () => {
  it("compares edges after a move, so a pure move changes nothing but `moved`", () => {
    const base = g("a/x.ts>a/y.ts", "b/z.ts>a/x.ts", "b/z.ts?./gone");
    const head = g("a/w.ts>a/y.ts", "b/z.ts>a/w.ts", "b/z.ts?./gone");
    const d = diffGraphs(base, head, { changed: ["a/w.ts"], renames: new Map([["a/x.ts", "a/w.ts"]]) });
    expect(d.added).toEqual([]);
    expect(d.removed).toEqual([]);
    expect(d.unresolved).toEqual([]);
    expect([...d.reversals, ...d.areaEdges]).toEqual([]);
    expect(d.moved).toEqual([{ from: "a/x.ts", to: "a/w.ts" }]);
    expect(d.structural).toBe(true);
  });

  it("still reports a layering reversal created by moving a file into another area", () => {
    const base = g("a/x.ts>a/y.ts", "a/q.ts>c/k.ts");
    const head = g("c/w.ts>a/y.ts", "a/q.ts>c/k.ts");
    const d = diffGraphs(base, head, { changed: ["c/w.ts"], renames: new Map([["a/x.ts", "c/w.ts"]]) });
    expect(d.added).toEqual([]);
    expect(d.reversals.map((r) => `${edge(r.edge)} ${r.fromFolder}>${r.toFolder}`)).toEqual(["c/w.ts>a/y.ts c>a"]);
    expect(d.areaEdges).toEqual([]);
  });
});
