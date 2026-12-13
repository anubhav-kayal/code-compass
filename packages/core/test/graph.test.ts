import { describe, expect, it } from "vitest";
import { folderOf, pathFinder, reverseReach, shortestPath, stronglyConnected } from "@code-compass/core";

const e = (from: string, to: string, typeOnly = false) => ({ from, to, typeOnly });

describe("stronglyConnected", () => {
  it("returns only components with a cycle, each sorted, largest first", () => {
    const edges = [e("a", "b"), e("b", "c"), e("c", "a"), e("c", "d"), e("x", "y"), e("y", "x")];
    expect(stronglyConnected(["a", "b", "c", "d", "x", "y"], edges)).toEqual([["a", "b", "c"], ["x", "y"]]);
  });

  it("ignores type-only edges, which do not create runtime cycles", () => {
    expect(stronglyConnected(["a", "b"], [e("a", "b"), e("b", "a", true)])).toEqual([]);
  });

  it("handles a long chain without overflowing the call stack", () => {
    const n = 200_000;
    const nodes = Array.from({ length: n }, (_, i) => `m${i}`);
    const edges = nodes.map((m, i) => e(m, nodes[(i + 1) % n]!));
    const comps = stronglyConnected(nodes, edges);
    expect(comps).toHaveLength(1);
    expect(comps[0]).toHaveLength(n);
  });

  it("is independent of input order", () => {
    const edges = [e("a", "b"), e("b", "a"), e("c", "d"), e("d", "c"), e("b", "c")];
    const one = stronglyConnected(["a", "b", "c", "d"], edges);
    const two = stronglyConnected(["d", "c", "b", "a"], [...edges].reverse());
    expect(two).toEqual(one);
  });
});

describe("shortestPath", () => {
  it("finds the shortest runtime path between two modules", () => {
    const edges = [e("a", "b"), e("b", "c"), e("c", "d"), e("a", "d")];
    expect(shortestPath(edges, "a", "d")).toEqual(["a", "d"]);
    expect(shortestPath(edges, "b", "d")).toEqual(["b", "c", "d"]);
  });

  it("returns null when there is no path or only a type-only one", () => {
    expect(shortestPath([e("a", "b", true)], "a", "b")).toBeNull();
    expect(shortestPath([e("a", "b")], "b", "a")).toBeNull();
  });
});

describe("reverseReach", () => {
  const edges = [e("b", "a"), e("c", "b"), e("d", "c"), e("t", "a")];

  it("collects dependents up to a hop limit, excluding the start", () => {
    expect([...reverseReach(["a"], edges, 1)].sort()).toEqual(["b", "t"]);
    expect([...reverseReach(["a"], edges, 2)].sort()).toEqual(["b", "c", "t"]);
  });

  it("is transitive without a limit", () => {
    expect([...reverseReach(["a"], edges)].sort()).toEqual(["b", "c", "d", "t"]);
  });
});

describe("folderOf", () => {
  it("truncates a file's directory to the given depth", () => {
    expect(folderOf("packages/core/src/a.ts", 2)).toBe("packages/core");
    expect(folderOf("source/utils/is.ts", 2)).toBe("source/utils");
    expect(folderOf("source/index.ts", 2)).toBe("source");
  });

  it("uses '.' for files at the repository root", () => {
    expect(folderOf("index.ts", 2)).toBe(".");
  });
});

describe("pathFinder", () => {
  it("answers many queries from one adjacency, matching shortestPath", () => {
    const edges = [e("a", "b"), e("b", "c"), e("a", "c"), e("c", "d"), e("d", "a", true), e("x", "a")];
    const find = pathFinder(edges);
    for (const [from, to] of [["a", "d"], ["a", "c"], ["d", "a"], ["x", "d"], ["d", "x"], ["a", "a"]] as const) {
      expect(find(from, to)).toEqual(shortestPath(edges, from, to));
    }
    expect(find("a", "d")).toEqual(["a", "c", "d"]);
    expect(find("d", "a")).toBeNull();
  });
});
