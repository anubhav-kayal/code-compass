/** Graph algorithms over module edges. Type-only edges never form runtime cycles or paths. */

export interface GraphEdge {
  from: string;
  to: string;
  typeOnly: boolean;
}

function runtimeAdjacency(edges: Iterable<GraphEdge>): Map<string, string[]> {
  const adj = new Map<string, string[]>();
  for (const e of edges) {
    if (e.typeOnly) continue;
    let out = adj.get(e.from);
    if (!out) adj.set(e.from, (out = []));
    out.push(e.to);
  }
  for (const out of adj.values()) out.sort();
  return adj;
}

/**
 * Strongly connected components with more than one module (import cycles), using an iterative Tarjan so
 * that repositories with very long import chains cannot overflow the call stack. Each component is sorted;
 * components are ordered largest first, then by their first module, so output is deterministic.
 */
export function stronglyConnected(nodes: Iterable<string>, edges: Iterable<GraphEdge>): string[][] {
  const adj = runtimeAdjacency(edges);
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const out: string[][] = [];
  let counter = 0;

  for (const root of [...nodes].sort()) {
    if (index.has(root)) continue;
    const work: Array<{ v: string; i: number }> = [{ v: root, i: 0 }];
    index.set(root, counter);
    low.set(root, counter++);
    stack.push(root);
    onStack.add(root);
    while (work.length) {
      const frame = work[work.length - 1]!;
      const next = adj.get(frame.v) ?? [];
      if (frame.i < next.length) {
        const w = next[frame.i++]!;
        if (!index.has(w)) {
          index.set(w, counter);
          low.set(w, counter++);
          stack.push(w);
          onStack.add(w);
          work.push({ v: w, i: 0 });
        } else if (onStack.has(w)) {
          low.set(frame.v, Math.min(low.get(frame.v)!, index.get(w)!));
        }
        continue;
      }
      work.pop();
      const parent = work[work.length - 1];
      if (parent) low.set(parent.v, Math.min(low.get(parent.v)!, low.get(frame.v)!));
      if (low.get(frame.v) === index.get(frame.v)) {
        const comp: string[] = [];
        let w: string;
        do {
          w = stack.pop()!;
          onStack.delete(w);
          comp.push(w);
        } while (w !== frame.v);
        if (comp.length > 1) out.push(comp.sort());
      }
    }
  }
  return out.sort((a, b) => b.length - a.length || (a[0]! < b[0]! ? -1 : 1));
}

/** Builds the runtime adjacency once and returns a shortest-path query: breadth-first, deterministic, inclusive of both ends, null when unreachable. */
export function pathFinder(edges: Iterable<GraphEdge>): (from: string, to: string) => string[] | null {
  const adj = runtimeAdjacency(edges);
  return (from, to) => {
    const prev = new Map<string, string | null>([[from, null]]);
    const queue = [from];
    for (let head = 0; head < queue.length; head++) {
      const n = queue[head]!;
      if (n === to) {
        const path = [n];
        for (let p = prev.get(n); p != null; p = prev.get(p)) path.unshift(p);
        return path;
      }
      for (const m of adj.get(n) ?? []) {
        if (!prev.has(m)) {
          prev.set(m, n);
          queue.push(m);
        }
      }
    }
    return null;
  };
}

/** Shortest runtime import path from `from` to `to` (inclusive), or null. */
export function shortestPath(edges: Iterable<GraphEdge>, from: string, to: string): string[] | null {
  return pathFinder(edges)(from, to);
}

/** Modules that import any of `start`, directly or within `maxHops` steps. The start modules are excluded. */
export function reverseReach(start: Iterable<string>, edges: Iterable<GraphEdge>, maxHops = Infinity): Set<string> {
  const rev = new Map<string, string[]>();
  for (const e of edges) {
    let ins = rev.get(e.to);
    if (!ins) rev.set(e.to, (ins = []));
    ins.push(e.from);
  }
  const origin = new Set(start);
  const seen = new Set<string>();
  let frontier = [...origin];
  for (let hop = 0; hop < maxHops && frontier.length; hop++) {
    const next: string[] = [];
    for (const n of frontier)
      for (const m of rev.get(n) ?? [])
        if (!seen.has(m) && !origin.has(m)) {
          seen.add(m);
          next.push(m);
        }
    frontier = next;
  }
  return seen;
}

/** The directory of a repository-relative file, truncated to `depth` segments ("." at the root). */
export function folderOf(file: string, depth: number): string {
  return file.split("/").slice(0, -1).slice(0, depth).join("/") || ".";
}
