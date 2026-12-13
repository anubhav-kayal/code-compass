/**
 * Spike: a structural diff of real commits with oxc-parser + oxc-resolver, to test whether the
 * `code-compass diff` output (10-killer-feature.md) is useful and quiet on real history.
 *
 *   OXC_DIR=<dir with oxc installed> npx tsx spike-diff.ts <repo> <depth> <base>..<head> [<base>..<head> ...]
 *
 * <depth> sets how many path segments make a "folder" for inferred layering (2 → packages/core).
 * Each pair prints one JSON line. Snapshots are materialised as detached worktrees in the OS temp dir.
 */
import fs from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { createRequire } from "module";

const req = createRequire(path.join(process.env.OXC_DIR || process.cwd(), "noop.js"));
const { parseSync, Visitor } = req("oxc-parser");
const { ResolverFactory } = req("oxc-resolver");

type Edge = { from: string; to: string; line: number; text: string; typeOnly: boolean };
const SRC = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const TEST = /(\.(spec|test)\.[cm]?[jt]sx?$)|(^|\/)(__tests__|test|tests)\//;
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-C", cwd, ...a], { encoding: "utf8", maxBuffer: 1 << 28 });

export function snapshot(repo: string, sha: string, slot: string): string {
  const dir = path.join(os.tmpdir(), `cc-diff-${path.basename(repo)}-${slot}`);
  if (!fs.existsSync(dir)) git(repo, "worktree", "add", "-q", "--detach", dir, sha);
  else git(dir, "checkout", "-q", "--detach", sha);
  return fs.realpathSync(dir);
}

export function graph(root: string) {
  const files = git(root, "ls-files").split("\n").filter((f) => SRC.test(f) && !f.includes("node_modules/") && !path.basename(f).startsWith("._") && !f.endsWith(".d.ts"));
  const set = new Set(files);
  const tsconfig = fs.existsSync(path.join(root, "tsconfig.json")) ? { configFile: path.join(root, "tsconfig.json"), references: "auto" } : undefined;
  const resolver = new ResolverFactory({ tsconfig, extensions: [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
    extensionAlias: { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] }, conditionNames: ["import", "require", "node", "default"], mainFields: ["types", "module", "main"] });
  const edges: Edge[] = [], unresolved: { from: string; specifier: string; line: number }[] = [];
  for (const rel of files) {
    const abs = path.join(root, rel), src = fs.readFileSync(abs, "utf8");
    const lineAt = (off: number) => src.slice(0, off).split("\n").length;
    const r = parseSync(rel, src);
    const specs: { s: string; off: number; typeOnly: boolean }[] = [];
    for (const i of r.module.staticImports) specs.push({ s: i.moduleRequest.value, off: i.start, typeOnly: i.entries.length > 0 && i.entries.every((e: any) => e.isType) });
    for (const e of r.module.staticExports) for (const x of e.entries) if (x.moduleRequest) specs.push({ s: x.moduleRequest.value, off: e.start, typeOnly: !!x.isType });
    new Visitor({
      ImportExpression(n: any) { if (typeof n.source?.value === "string") specs.push({ s: n.source.value, off: n.start, typeOnly: false }); },
      CallExpression(n: any) { if (n.callee?.name === "require" && typeof n.arguments?.[0]?.value === "string") specs.push({ s: n.arguments[0].value, off: n.start, typeOnly: false }); },
    }).visit(r.program);
    const seen = new Map<string, Edge>();
    for (const { s, off, typeOnly } of specs) {
      const res = resolver.sync(path.dirname(abs), s);
      if (!res.path) { if (s.startsWith(".")) unresolved.push({ from: rel, specifier: s, line: lineAt(off) }); continue; }
      if (res.path.includes("/node_modules/")) continue;
      const to = path.relative(root, res.path).split(path.sep).join("/");
      if (!set.has(to) || to === rel) continue;
      const prev = seen.get(to);
      if (prev) { prev.typeOnly &&= typeOnly; continue; }
      const line = lineAt(off);
      const stmt = src.slice(off, off + 400); const end = stmt.search(/;|\n\s*\n/);
      seen.set(to, { from: rel, to, line, text: (end > 0 ? stmt.slice(0, end) : stmt).replace(/\s+/g, " ").trim().slice(0, 160), typeOnly });
    }
    edges.push(...seen.values());
  }
  return { files: set, edges, unresolved };
}

export function sccs(nodes: Iterable<string>, edges: Edge[]): string[][] {
  const adj = new Map<string, string[]>();
  for (const e of edges) if (!e.typeOnly) (adj.get(e.from) ?? adj.set(e.from, []).get(e.from)!).push(e.to);
  let i = 0; const idx = new Map<string, number>(), low = new Map<string, number>(), on = new Set<string>(), st: string[] = [], out: string[][] = [];
  const visit = (v: string) => {
    idx.set(v, i); low.set(v, i++); st.push(v); on.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) { visit(w); low.set(v, Math.min(low.get(v)!, low.get(w)!)); } else if (on.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) { const c: string[] = []; let w; do { w = st.pop()!; on.delete(w); c.push(w); } while (w !== v); if (c.length > 1) out.push(c.sort()); }
  };
  for (const n of nodes) if (!idx.has(n)) visit(n);
  return out;
}

const folder = (f: string, d: number) => f.split("/").slice(0, -1).slice(0, d).join("/") || "."; // directory of f, truncated to d segments
export function reverseReach(start: string[], edges: Edge[], maxHops = Infinity): Set<string> {
  const rev = new Map<string, string[]>();
  for (const e of edges) (rev.get(e.to) ?? rev.set(e.to, []).get(e.to)!).push(e.from);
  const seen = new Set<string>(); let frontier = [...start];
  for (let hop = 0; hop < maxHops && frontier.length; hop++) {
    const next: string[] = [];
    for (const n of frontier) for (const m of rev.get(n) ?? []) if (!seen.has(m)) { seen.add(m); next.push(m); }
    frontier = next;
  }
  return seen;
}
/** Shortest runtime path to -> ... -> from, i.e. the cycle that the new edge from -> to closes (null if none). */
function closedCycle(e: Edge, edges: Edge[]): string[] | null {
  const adj = new Map<string, string[]>();
  for (const x of edges) if (!x.typeOnly) (adj.get(x.from) ?? adj.set(x.from, []).get(x.from)!).push(x.to);
  const prev = new Map<string, string>([[e.to, ""]]); const q = [e.to];
  while (q.length) {
    const n = q.shift()!;
    if (n === e.from) { const p = [n]; let c = n; while (prev.get(c)) { c = prev.get(c)!; p.unshift(c); } return [e.from, ...p]; }
    for (const m of adj.get(n) ?? []) if (!prev.has(m)) { prev.set(m, n); q.push(m); }
  }
  return null;
}

const [repo, depthArg, ...ranges] = require.main === module ? process.argv.slice(2) : [];
const depth = Number(depthArg);
for (const range of ranges ?? []) {
  const [base, head] = range.split("..");
  const t0 = performance.now();
  const b = graph(snapshot(repo, base, "base")), h = graph(snapshot(repo, head, "head"));
  const key = (e: Edge) => `${e.from}\u0000${e.to}`;
  const bKeys = new Set(b.edges.map(key)), hKeys = new Set(h.edges.map(key));
  const added = h.edges.filter((e) => !bKeys.has(key(e))), removed = b.edges.filter((e) => !hKeys.has(key(e)));
  const baseScc = sccs(b.files, b.edges), headScc = sccs(h.files, h.edges);
  const sccSummary = { base: { count: baseScc.length, largest: Math.max(0, ...baseScc.map((c) => c.length)) }, head: { count: headScc.length, largest: Math.max(0, ...headScc.map((c) => c.length)) } };
  // A closed cycle is "new" unless its pre-existing modules all sat in one cycle cluster (SCC) at base already.
  const sccOf = new Map<string, number>(); baseScc.forEach((c, i) => c.forEach((n) => sccOf.set(n, i)));
  const seenSets = new Set<string>();
  const cyclesClosed = added.filter((e) => !e.typeOnly).map((e) => ({ edge: `${e.from} -> ${e.to}`, line: e.line, path: closedCycle(e, h.edges) }))
    .filter((c): c is { edge: string; line: number; path: string[] } => !!c.path)
    .filter((c) => { const k = [...new Set(c.path)].sort().join("|"); return !seenSets.has(k) && !!seenSets.add(k); })
    .map((c) => {
      const old = c.path.filter((n) => b.files.has(n)), ids = new Set(old.map((n) => sccOf.get(n)));
      const extendsExisting = old.length >= 2 && ids.size === 1 && !ids.has(undefined);
      return { ...c, kind: extendsExisting ? "extends-existing" : "new", clusterSizeAtBase: extendsExisting ? baseScc[[...ids][0]!].length : 0 };
    });
  const newCycles = cyclesClosed.filter((c) => c.kind === "new").length;
  const fb = new Set(b.edges.filter((e) => !TEST.test(e.from)).map((e) => `${folder(e.from, depth)}>${folder(e.to, depth)}`));
  const layering = added.filter((e) => !TEST.test(e.from) && folder(e.from, depth) !== folder(e.to, depth) && !fb.has(`${folder(e.from, depth)}>${folder(e.to, depth)}`))
    .map((e) => ({ ...e, fromFolder: folder(e.from, depth), toFolder: folder(e.to, depth), reverseExistsAtBase: fb.has(`${folder(e.to, depth)}>${folder(e.from, depth)}`) }));
  const changed = git(repo, "diff", "--name-only", `${base}..${head}`).split("\n").filter((f) => h.files.has(f));
  const fanIn = changed.filter((f) => !TEST.test(f)).map((f) => ({ file: f, direct: reverseReach([f], h.edges, 1).size, transitive: reverseReach([f], h.edges).size })).sort((a, c) => c.transitive - a.transitive).slice(0, 5);
  const changedTests = changed.filter((f) => TEST.test(f)); // a changed test file is always affected
  const affectedDirect = [...new Set([...changedTests, ...[...reverseReach(changed, h.edges, 2)].filter((f) => TEST.test(f))])];
  const affected = [...new Set([...changedTests, ...[...reverseReach(changed, h.edges)].filter((f) => TEST.test(f))])];
  const prodAdded = added.filter((e) => !TEST.test(e.from));
  const structural = prodAdded.length + removed.filter((e) => !TEST.test(e.from)).length + newCycles + layering.length > 0;
  console.log(JSON.stringify({ repo: path.basename(repo), base, head, subject: git(repo, "log", "-1", "--format=%s", head).trim(), ms: Math.round(performance.now() - t0),
    files: h.files.size, edges: h.edges.length, changedSourceFiles: changed.length, structural,
    added: prodAdded, addedInTests: added.length - prodAdded.length, removed: removed.filter((e) => !TEST.test(e.from)),
    sccSummary, cyclesClosed, layering, fanIn, affectedTestsWithin2Hops: affectedDirect.length, affectedTestsTransitive: affected.length, affectedTestsSample: affectedDirect.slice(0, 8),
    unresolvedNew: h.unresolved.length - b.unresolved.length }));
}
