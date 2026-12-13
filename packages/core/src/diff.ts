import { isNonProductionFile, isTestFile, type ExternalUse, type ModuleEdge, type ModuleGraph, type UnresolvedImport } from "./build.js";
import { folderOf, pathFinder, reverseReach, stronglyConnected } from "./graph.js";

export interface ClosedCycle {
  /** The added edge that closes the cycle. */
  edge: ModuleEdge;
  /** The shortest runtime cycle through the edge: from → to → … → from. */
  path: string[];
  /** "extends-existing" when every module that existed at the base sat in one base cycle cluster. */
  kind: "new" | "extends-existing";
  /** Size of that base cluster (0 for a new cycle). */
  clusterSize: number;
}

export interface FolderEdge {
  edge: ModuleEdge;
  fromFolder: string;
  toFolder: string;
}

export interface DiffResult {
  depth: number;
  /** Added and removed edges from production files. Edges from test and Storybook files are only counted (`addedInTests`). */
  added: ModuleEdge[];
  addedInTests: number;
  removed: ModuleEdge[];
  cycles: ClosedCycle[];
  /** Inferred layering: a new folder edge A→B where B→A existed at the base (a folder cycle). */
  reversals: Array<FolderEdge & { reverseEdges: ModuleEdge[] }>;
  /** New folder edges with no reverse at the base. */
  areaEdges: FolderEdge[];
  removedAreas: Array<{ fromFolder: string; toFolder: string }>;
  /** `testOnly`: every use is from a test or Storybook file (the name is kept for schemaVersion 1). */
  externals: { added: Array<{ name: string; uses: number; testOnly: boolean; first: ExternalUse }>; removed: string[] };
  hubEdges: Array<{ edge: ModuleEdge; fanIn: number }>;
  affectedTests: string[];
  unresolved: UnresolvedImport[];
  /** Files moved between base and head (edges are compared after the move). */
  moved: Array<{ from: string; to: string }>;
  /** False when the change has no structural effect: the Action then stays silent. */
  structural: boolean;
}

export interface DiffOptions {
  /** Repository-relative files changed between base and head. */
  changed: string[];
  /** Path segments that make a folder for inferred layering (default 2: `packages/core`). */
  depth?: number;
  /** Base path → head path of renamed files; base edges, modules and unresolved imports are mapped through it. */
  renames?: ReadonlyMap<string, string>;
}

/** Added edges into modules with at least this many direct importers are "hub edges" (10 §3). */
function hubThreshold(fanIn: Map<string, number>): number {
  const sorted = [...fanIn.values()].sort((a, b) => b - a);
  const top1 = sorted[Math.floor(sorted.length / 100)] ?? Infinity;
  return Math.max(5, Math.min(25, top1));
}

/** Compare two module graphs (merge-base and head) and derive every section of the diff report. */
export function diffGraphs(originalBase: ModuleGraph, head: ModuleGraph, opts: DiffOptions): DiffResult {
  const depth = opts.depth ?? 2;
  const renames = opts.renames ?? new Map<string, string>();
  const rn = (p: string) => renames.get(p) ?? p;
  const base: ModuleGraph = renames.size
    ? {
        ...originalBase,
        modules: originalBase.modules.map(rn),
        edges: originalBase.edges.map((e) => ({ ...e, from: rn(e.from), to: rn(e.to) })),
        unresolved: originalBase.unresolved.map((u) => ({ ...u, from: rn(u.from) })),
      }
    : originalBase;
  const baseModuleSet = new Set(originalBase.modules);
  const headModuleSet = new Set(head.modules);
  const moved = [...renames]
    .filter(([from, to]) => baseModuleSet.has(from) || headModuleSet.has(to))
    .map(([from, to]) => ({ from, to }))
    .sort((a, b) => (a.from < b.from ? -1 : 1));
  const movedTo = new Set(moved.map((m) => m.to));
  const key = (e: { from: string; to: string }) => `${e.from}\0${e.to}`;
  const baseKeys = new Set(base.edges.map(key));
  const headKeys = new Set(head.edges.map(key));
  const addedAll = head.edges.filter((e) => !baseKeys.has(key(e)));
  const added = addedAll.filter((e) => !isNonProductionFile(e.from));
  const removed = base.edges.filter((e) => !headKeys.has(key(e)) && !isNonProductionFile(e.from));

  // Cycles: each added runtime edge that closes a cycle, deduplicated by the cycle's module set.
  const baseModules = new Set(base.modules);
  const clusterOf = new Map<string, string[]>();
  for (const c of stronglyConnected(base.modules, base.edges)) for (const m of c) clusterOf.set(m, c);
  const seenCycles = new Set<string>();
  const cycles: ClosedCycle[] = [];
  const headPath = pathFinder(head.edges);
  for (const edge of added.filter((e) => !e.typeOnly)) {
    const back = headPath(edge.to, edge.from);
    if (!back) continue;
    const id = [...new Set(back)].sort().join("\0");
    if (seenCycles.has(id)) continue;
    seenCycles.add(id);
    const clusters = new Set(back.filter((m) => baseModules.has(m)).map((m) => clusterOf.get(m)));
    const cluster = clusters.size === 1 ? [...clusters][0] : undefined;
    const old = back.filter((m) => baseModules.has(m)).length;
    cycles.push({ edge, path: [edge.from, ...back], kind: cluster && old >= 2 ? "extends-existing" : "new", clusterSize: cluster && old >= 2 ? cluster.length : 0 });
  }

  // Inferred layering over the folder graph, test and Storybook files excluded.
  const folders = (e: ModuleEdge) => [folderOf(e.from, depth), folderOf(e.to, depth)] as const;
  const pairs = (edges: ModuleEdge[]) => {
    const out = new Map<string, ModuleEdge[]>();
    for (const e of edges) {
      const [a, b] = folders(e);
      if (a === b || isNonProductionFile(e.from)) continue;
      const k = `${a}\0${b}`;
      (out.get(k) ?? out.set(k, []).get(k)!).push(e);
    }
    return out;
  };
  const basePairs = pairs(originalBase.edges);
  const headPairs = pairs(head.edges);
  const reversals: DiffResult["reversals"] = [];
  const areaEdges: FolderEdge[] = [];
  const candidates = [...added, ...head.edges.filter((e) => (movedTo.has(e.from) || movedTo.has(e.to)) && !isNonProductionFile(e.from))];
  for (const edge of [...new Map(candidates.map((e) => [key(e), e])).values()]) {
    const [fromFolder, toFolder] = folders(edge);
    if (fromFolder === toFolder || basePairs.has(`${fromFolder}\0${toFolder}`)) continue;
    const reverseEdges = basePairs.get(`${toFolder}\0${fromFolder}`);
    if (reverseEdges) reversals.push({ edge, fromFolder, toFolder, reverseEdges });
    else areaEdges.push({ edge, fromFolder, toFolder });
  }
  const removedAreas = [...basePairs.keys()].filter((k) => !headPairs.has(k)).sort().map((k) => {
    const [fromFolder, toFolder] = k.split("\0") as [string, string];
    return { fromFolder, toFolder };
  });

  // Externals: packages used at the head but not at the base, and the reverse.
  const baseNames = new Set(base.externals.map((x) => x.name));
  const headUses = new Map<string, ExternalUse[]>();
  for (const x of head.externals) (headUses.get(x.name) ?? headUses.set(x.name, []).get(x.name)!).push(x);
  const externals = {
    added: [...headUses].filter(([n]) => !baseNames.has(n)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, uses]) => ({ name, uses: uses.length, testOnly: uses.every((u) => isNonProductionFile(u.from)), first: uses[0]! })),
    removed: [...baseNames].filter((n) => !headUses.has(n)).sort(),
  };

  // Hub edges: added edges into modules with high direct fan-in at the head.
  const fanIn = new Map<string, number>();
  for (const e of head.edges) fanIn.set(e.to, (fanIn.get(e.to) ?? 0) + 1);
  const threshold = hubThreshold(fanIn);
  const hubEdges = added.filter((e) => (fanIn.get(e.to) ?? 0) >= threshold).map((edge) => ({ edge, fanIn: fanIn.get(edge.to)! }));

  // Likely affected tests: changed tests, and tests within two import hops of a changed module.
  const headModules = new Set(head.modules);
  const changed = opts.changed.filter((f) => headModules.has(f));
  const affectedTests = [...new Set([...changed.filter(isTestFile), ...[...reverseReach(changed, head.edges, 2)].filter(isTestFile)])].sort();

  const ukey = (u: UnresolvedImport) => `${u.from}\0${u.specifier}`;
  const baseUnresolved = new Set(base.unresolved.map(ukey));
  const unresolved = head.unresolved.filter((u) => !baseUnresolved.has(ukey(u)));

  return {
    depth, added, addedInTests: addedAll.length - added.length, removed, cycles, reversals, areaEdges, removedAreas,
    externals, hubEdges, affectedTests, unresolved, moved,
    structural: moved.length + added.length + removed.length + externals.added.length + unresolved.length > 0,
  };
}
