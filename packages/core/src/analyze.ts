import { buildModuleGraph, type ModuleGraph, type UnresolvedImport } from "./build.js";
import { diffGraphs, type DiffResult } from "./diff.js";
import { changedFiles, defaultBaseRef, mergeBase, renamedFiles, repoRoot, resolveCommit } from "./git.js";
import { stronglyConnected } from "./graph.js";
import type { LanguagePlugin } from "./ir.js";
import { gitRefSnapshot, workingTreeSnapshot, type Snapshot } from "./snapshot.js";

/** The head value that means "the working tree as it is on disk, uncommitted changes included". */
export const WORKTREE = "WORKTREE";

export interface DiffReport extends DiffResult {
  base: { ref: string; commit: string };
  head: { ref: string; commit: string | null };
  changedFiles: string[];
  stats: { base: ModuleGraph["stats"]; head: ModuleGraph["stats"] };
  ms: number;
}

export interface DiffRequest {
  cwd: string;
  /** Compared through its merge-base with the head. Default: the repository's default branch. */
  base?: string;
  /** A ref, or WORKTREE (the default). */
  head?: string;
  depth?: number;
  plugins: LanguagePlugin[];
}

/** `code-compass diff`: the structural change between the merge-base of `base` and `head`, and `head`. */
export function runDiff(req: DiffRequest): DiffReport {
  const t0 = performance.now();
  const root = repoRoot(req.cwd);
  const baseRef = req.base ?? defaultBaseRef(root);
  const headRef = req.head ?? WORKTREE;
  const headCommit = headRef === WORKTREE ? null : resolveCommit(root, headRef);
  resolveCommit(root, baseRef); // a clear error for a mistyped base, before merge-base
  const baseCommit = mergeBase(root, baseRef, headCommit ?? "HEAD");

  const snapshots: Snapshot[] = [];
  let base: ModuleGraph;
  let head: ModuleGraph;
  try {
    const baseSnapshot = gitRefSnapshot(root, baseCommit, "base");
    snapshots.push(baseSnapshot);
    base = buildModuleGraph(baseSnapshot, req.plugins);
    const headSnapshot = headCommit ? gitRefSnapshot(root, headCommit, "head") : workingTreeSnapshot(root);
    snapshots.push(headSnapshot);
    head = buildModuleGraph(headSnapshot, req.plugins);
  } finally {
    for (const s of snapshots) s.dispose?.();
  }
  const changed = changedFiles(root, baseCommit, headCommit);

  return {
    ...diffGraphs(base, head, { changed, depth: req.depth, renames: renamedFiles(root, baseCommit, headCommit) }),
    base: { ref: baseRef, commit: baseCommit },
    head: { ref: headRef, commit: headCommit },
    changedFiles: changed,
    stats: { base: base.stats, head: head.stats },
    ms: Math.round(performance.now() - t0),
  };
}

export interface CheckReport {
  snapshot: { ref: string; commit: string | null };
  stats: ModuleGraph["stats"];
  /** Runtime cycle clusters (strongly connected components), largest first. */
  cycles: string[][];
  unresolved: UnresolvedImport[];
  parseErrors: ModuleGraph["parseErrors"];
}

/** `code-compass check`: the health of one snapshot (the working tree by default). */
export function runCheck(req: { cwd: string; ref?: string; plugins: LanguagePlugin[] }): CheckReport {
  const root = repoRoot(req.cwd);
  const ref = req.ref ?? WORKTREE;
  const snapshot = ref === WORKTREE ? workingTreeSnapshot(root) : gitRefSnapshot(root, resolveCommit(root, ref), "head");
  let g: ModuleGraph;
  try {
    g = buildModuleGraph(snapshot, req.plugins);
  } finally {
    snapshot.dispose?.();
  }
  return {
    snapshot: { ref, commit: snapshot.commit },
    stats: g.stats,
    cycles: stronglyConnected(g.modules, g.edges),
    unresolved: g.unresolved,
    parseErrors: g.parseErrors,
  };
}
