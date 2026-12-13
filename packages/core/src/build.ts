import { createBarrelTracer } from "./barrels.js";
import type { FileFacts, ImportFact, ImportKind, LanguagePlugin, Resolution, Span } from "./ir.js";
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
  stats: { modules: number; imports: number; internal: number; external: number; unresolved: number; computed: number; ms: number };
  /** Extracted facts per module (not serialised): barrel attribution and `explain` use them. */
  facts: Map<string, FileFacts>;
}

const TEST = /(\.(spec|test)\.[cm]?[jt]sx?$)|((^|\/)(__tests__|test|tests)\/)|((^|\/)test_[^/]*\.py$)|(_test\.(py|go)$)/;

/** Test files by common conventions. They are excluded from layering and listed as "affected tests". */
export function isTestFile(file: string): boolean {
  return TEST.test(file);
}

/** Tests and Storybook stories: not production structure. */
export function isNonProductionFile(file: string): boolean {
  return isTestFile(file) || /\.(stories|story)\.[cm]?[jt]sx?$/.test(file);
}

/** Extract and resolve every module of a snapshot with the first plugin that matches each file. */
export interface BuildOptions {
  /** Attribute named imports from barrels to the declaring module (default true). Off = raw resolution. */
  attributeBarrels?: boolean;
}

export function buildModuleGraph(snapshot: Snapshot, plugins: LanguagePlugin[], opts: BuildOptions = {}): ModuleGraph {
  const t0 = performance.now();
  const owner = new Map<string, LanguagePlugin>();
  for (const file of snapshot.files) {
    const plugin = plugins.find((p) => p.matches(file));
    if (plugin) owner.set(file, plugin);
  }
  const modules = [...owner.keys()].sort();
  const moduleSet = new Set(modules);
  const resolvers = new Map(plugins.map((p) => [p, p.createResolver({ root: snapshot.root, files: moduleSet, paths: snapshot.files })]));

  const facts = new Map<string, FileFacts>();
  const edges: ModuleEdge[] = [];
  const externals: ExternalUse[] = [];
  const unresolved: UnresolvedImport[] = [];
  const parseErrors: ModuleGraph["parseErrors"] = [];
  let imports = 0;
  let computed = 0;

  for (const file of modules) {
    const source = snapshot.read(file);
    if (source === null) continue;
    const f = owner.get(file)!.extract(file, source);
    facts.set(file, f);
    computed += f.computedImports ?? 0;
    if (f.parseErrors.length) parseErrors.push({ file, messages: f.parseErrors });
  }

  const cache = new Map<string, Resolution>();
  const resolve = (file: string, specifier: string): Resolution => {
    const key = `${owner.get(file)!.id}\0${file}\0${specifier}`;
    let r = cache.get(key);
    if (!r) cache.set(key, (r = resolvers.get(owner.get(file)!)!(file, specifier)));
    return r;
  };
  const trace = createBarrelTracer(facts, (file, spec) => {
    const r = resolve(file, spec);
    return r.kind === "internal" ? r.path : null;
  });

  for (const [file, f] of facts) {
    const byTarget = new Map<string, ModuleEdge>();
    const add = (to: string, imp: ImportFact, via: string[], typeOnly = imp.typeOnly) => {
      if (to === file) return;
      const seen = byTarget.get(to);
      if (seen) seen.typeOnly &&= typeOnly;
      else byTarget.set(to, { from: file, to, kind: imp.kind, specifier: imp.specifier, typeOnly, span: imp.span, ...(via.length ? { via } : {}) });
    };
    for (const imp of f.imports) {
      imports++;
      const r = resolve(file, imp.specifier);
      if (r.kind === "external") externals.push({ from: file, name: r.name, span: imp.span });
      else if (r.kind === "unresolved") unresolved.push({ from: file, specifier: imp.specifier, reason: r.reason, span: imp.span });
      else if (r.kind === "internal") {
        // Named imports from a barrel are attributed to the declaring modules; everything else stays put.
        const barrel = opts.attributeBarrels !== false && imp.kind === "static" && Array.isArray(imp.names) && (facts.get(r.path)?.reexports.length ?? 0) > 0;
        if (!barrel) add(r.path, imp, []);
        else for (const name of imp.names as string[]) {
          const a = trace(r.path, name);
          add(a?.module ?? r.path, imp, a?.via ?? [], imp.typeOnly || (imp.typeNames?.includes(name) ?? false));
        }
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
    stats: { modules: modules.length, imports, internal: edges.length, external: externals.length, unresolved: unresolved.length, computed, ms: Math.round(performance.now() - t0) },
    facts,
  };
}
