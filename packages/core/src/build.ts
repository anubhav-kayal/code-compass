import type { FileFacts, ImportKind, LanguagePlugin, Span } from "./ir.js";
import type { Snapshot } from "./snapshot.js";

/** An import between two analysed modules. One edge per (from, to) pair; the first statement is the evidence. */
export interface ModuleEdge {
  from: string;
  to: string;
  kind: ImportKind;
  specifier: string;
  typeOnly: boolean;
  span: Span;
  /** Barrel modules the import was traced through, when it was attributed to the declaring module. */
  via?: string[];
}

export interface ExternalUse {
  from: string;
  name: string;
  span: Span;
}

export interface UnresolvedImport {
  from: string;
  specifier: string;
  reason: string;
  span: Span;
}

export interface ModuleGraph {
  snapshot: { label: string; commit: string | null };
  /** Analysed modules, sorted. */
  modules: string[];
  edges: ModuleEdge[];
  externals: ExternalUse[];
  unresolved: UnresolvedImport[];
  parseErrors: Array<{ file: string; messages: string[] }>;
  stats: { modules: number; imports: number; internal: number; external: number; unresolved: number; ms: number };
  /** Extracted facts per module (not serialised): barrel attribution and `explain` use them. */
  facts: Map<string, FileFacts>;
}

const TEST = /(\.(spec|test)\.[cm]?[jt]sx?$)|((^|\/)(__tests__|test|tests)\/)|((^|\/)test_[^/]*\.py$)|(_test\.(py|go)$)/;

/** Test files by common conventions. They are excluded from layering and listed as "affected tests". */
export function isTestFile(file: string): boolean {
  return TEST.test(file);
}

/** Extract and resolve every module of a snapshot with the first plugin that matches each file. */
export function buildModuleGraph(snapshot: Snapshot, plugins: LanguagePlugin[]): ModuleGraph {
  const t0 = performance.now();
  const owner = new Map<string, LanguagePlugin>();
  for (const file of snapshot.files) {
    const plugin = plugins.find((p) => p.matches(file));
    if (plugin) owner.set(file, plugin);
  }
  const modules = [...owner.keys()].sort();
  const moduleSet = new Set(modules);
  const resolvers = new Map(plugins.map((p) => [p, p.createResolver({ root: snapshot.root, files: moduleSet })]));

  const facts = new Map<string, FileFacts>();
  const edges: ModuleEdge[] = [];
  const externals: ExternalUse[] = [];
  const unresolved: UnresolvedImport[] = [];
  const parseErrors: ModuleGraph["parseErrors"] = [];
  let imports = 0;

  for (const file of modules) {
    const source = snapshot.read(file);
    if (source === null) continue;
    const plugin = owner.get(file)!;
    const f = plugin.extract(file, source);
    facts.set(file, f);
    if (f.parseErrors.length) parseErrors.push({ file, messages: f.parseErrors });
    const resolve = resolvers.get(plugin)!;
    const byTarget = new Map<string, ModuleEdge>();
    for (const imp of f.imports) {
      imports++;
      const r = resolve(file, imp.specifier);
      if (r.kind === "external") externals.push({ from: file, name: r.name, span: imp.span });
      else if (r.kind === "unresolved") unresolved.push({ from: file, specifier: imp.specifier, reason: r.reason, span: imp.span });
      else if (r.kind === "internal" && r.path !== file) {
        const seen = byTarget.get(r.path);
        if (seen) seen.typeOnly &&= imp.typeOnly;
        else byTarget.set(r.path, { from: file, to: r.path, kind: imp.kind, specifier: imp.specifier, typeOnly: imp.typeOnly, span: imp.span });
      }
    }
    edges.push(...[...byTarget.values()].sort((a, b) => (a.to < b.to ? -1 : 1)));
  }

  return {
    snapshot: { label: snapshot.label, commit: snapshot.commit },
    modules,
    edges,
    externals,
    unresolved,
    parseErrors,
    stats: { modules: modules.length, imports, internal: edges.length, external: externals.length, unresolved: unresolved.length, ms: Math.round(performance.now() - t0) },
    facts,
  };
}
