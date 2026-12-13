import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { parseSync } from "oxc-parser";
import { ResolverFactory } from "oxc-resolver";
import type { Resolution, ResolveContext } from "@code-compass/core";

/** The package an external specifier belongs to: "@scope/pkg/sub" → "@scope/pkg", "pkg/sub" → "pkg". */
export function externalName(specifier: string): string {
  const parts = specifier.split("/");
  return (specifier.startsWith("@") ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
}

const readJson = (file: string): any => {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
};

const MAX_ALTERNATIVES = 64;

/** Expands `{a,b}` alternations of a segment into plain wildcard patterns; null when there would be too many. */
function expandBraces(seg: string): string[] | null {
  const open = seg.indexOf("{");
  const close = open < 0 ? -1 : seg.indexOf("}", open);
  if (close < 0) return [seg];
  const out: string[] = [];
  for (const alt of seg.slice(open + 1, close).split(",")) {
    const rest = expandBraces(seg.slice(0, open) + alt + seg.slice(close + 1));
    if (!rest) return null;
    out.push(...rest);
    if (out.length > MAX_ALTERNATIVES) return null;
  }
  return out;
}

/** Linear-time wildcard match: `*` any run, `?` any one character (segments contain no `/`). */
function wildcard(pattern: string, text: string): boolean {
  let p = 0;
  let t = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === "?" || pattern[p] === text[t])) (p++, t++);
    else if (p < pattern.length && pattern[p] === "*") (star = p++, (mark = t));
    else if (star >= 0) (p = star + 1, (t = ++mark));
    else return false;
  }
  while (pattern[p] === "*") p++;
  return p === pattern.length;
}

/** A glob as segments: `null` is `**` (zero or more whole segments), otherwise the alternatives of one segment. */
type Glob = (string[] | null)[];
function compileGlob(glob: string): Glob | null {
  const out: Glob = [];
  for (const seg of glob.split(/\/(?![^{]*})/)) {
    if (seg === "**") out.push(null);
    else {
      const alts = expandBraces(seg);
      if (!alts) return null;
      out.push(alts);
    }
  }
  return out;
}

function matchGlob(glob: Glob, file: string): boolean {
  const m = glob.length;
  const close = (at: boolean[]) => {
    for (let k = 0; k < m; k++) if (at[k] && glob[k] === null) at[k + 1] = true;
    return at;
  };
  let cur = close([true, ...Array<boolean>(m).fill(false)]);
  for (const part of file.split("/")) {
    const next = Array<boolean>(m + 1).fill(false);
    for (let k = 0; k < m; k++) {
      if (!cur[k]) continue;
      const alts = glob[k];
      if (alts === null) next[k] = true;
      else if (alts!.some((a) => wildcard(a, part))) next[k + 1] = true;
    }
    cur = close(next);
  }
  return cur[m]!;
}

const MAX_STARS = 8;
const warned = new Set<string>();

const normalisePattern = (p: string): string => p.trim().replace(/^\.\//, "").replace(/\/+$/, "");

const yamlItem = (raw: string): string => {
  const t = raw.trim();
  const quoted = /^(["'])(.*?)\1/.exec(t);
  return quoted ? quoted[2]! : t.replace(/\s+#.*$/, "").trim();
};

/** Items of the top-level `packages:` list in pnpm-workspace.yaml, block (indented or not) or inline. */
function pnpmPatterns(text: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    const key = /^([^\s-][^:]*):\s*(.*)$/.exec(line);
    if (key) {
      inPackages = key[1] === "packages";
      const flow = inPackages && /^\[(.*)\]/.exec(key[2]!.trim());
      if (flow) for (const item of flow[1]!.split(",")) if (yamlItem(item)) out.push(yamlItem(item));
      continue;
    }
    const m = inPackages && /^\s*-\s+(.*)$/.exec(line);
    if (m && yamlItem(m[1]!)) out.push(yamlItem(m[1]!));
  }
  return out;
}

/** Every package.json in the repository when the snapshot lists none; skips node_modules and dot folders. */
function scanManifests(root: string): string[] {
  const out: string[] = [];
  const walk = (rel: string): void => {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(path.join(root, rel), { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries.sort((x, y) => (x.name < y.name ? -1 : 1))) {
      if (e.isDirectory() && e.name !== "node_modules" && !e.name.startsWith(".")) walk(rel ? `${rel}/${e.name}` : e.name);
      else if (e.isFile() && e.name === "package.json") out.push(rel ? `${rel}/${e.name}` : e.name);
    }
  };
  walk("");
  return out;
}

/** Workspace package name → repository-relative directory, matching package.json workspaces and pnpm-workspace.yaml against the manifests. */
function workspacePackages(root: string, manifests: readonly string[]): Map<string, string> {
  const manifest = readJson(path.join(root, "package.json"));
  const patterns: string[] = [...(Array.isArray(manifest?.workspaces) ? manifest.workspaces : (manifest?.workspaces?.packages ?? []))];
  try {
    patterns.push(...pnpmPatterns(fs.readFileSync(path.join(root, "pnpm-workspace.yaml"), "utf8")));
  } catch {}
  const include: Glob[] = [];
  const exclude: Glob[] = [];
  for (const raw of patterns) {
    if (typeof raw !== "string") continue;
    const negated = raw.startsWith("!");
    const glob = normalisePattern(negated ? raw.slice(1) : raw);
    if (!glob) continue;
    const stars = glob.split("/").reduce((n, seg) => n + (seg === "**" ? 0 : (seg.match(/\*/g)?.length ?? 0)), 0);
    const compiled = stars > MAX_STARS ? null : compileGlob(glob);
    if (!compiled) {
      if (!warned.has(raw)) {
        warned.add(raw);
        console.warn(`code-compass: skipping workspace pattern "${raw}" (too complex: more than ${MAX_STARS} wildcards or ${MAX_ALTERNATIVES} alternatives)`);
      }
      continue;
    }
    (negated ? exclude : include).push(compiled);
  }
  const out = new Map<string, string>();
  for (const file of manifests) {
    const dir = path.posix.dirname(file);
    if (dir === "." || !include.some((g) => matchGlob(g, dir)) || exclude.some((g) => matchGlob(g, dir))) continue;
    const name = readJson(path.join(root, file))?.name;
    if (typeof name === "string") out.set(name, dir);
  }
  return out;
}

const EXPORT_CONDITIONS = ["source", "development", "import", "require", "node", "default", "types"];

/** The first target an exports value yields for the conditions, descending into nested objects and arrays. */
function exportTarget(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) {
    for (const v of value) {
      const t = exportTarget(v);
      if (t) return t;
    }
    return null;
  }
  if (value && typeof value === "object")
    for (const cond of EXPORT_CONDITIONS)
      if (cond in value) {
        const t = exportTarget((value as Record<string, unknown>)[cond]);
        if (t) return t;
      }
  return null;
}

/** The target for "." or "./sub" in a package.json exports field: a path, null when explicitly blocked, undefined when there is no entry. */
function exportsEntry(exports: unknown, sub: string): string | null | undefined {
  if (exports === undefined || exports === null) return undefined;
  const isMap = typeof exports === "object" && !Array.isArray(exports) && Object.keys(exports).some((k) => k.startsWith("."));
  const map: Record<string, unknown> = isMap ? (exports as Record<string, unknown>) : { ".": exports };
  const key = sub ? `./${sub}` : ".";
  if (key in map) return map[key] === null ? null : (exportTarget(map[key]) ?? undefined);
  const patterns = Object.keys(map)
    .filter((k) => k.includes("*"))
    .sort((a, b) => b.indexOf("*") - a.indexOf("*") || b.length - a.length);
  for (const pattern of patterns) {
    const star = pattern.indexOf("*");
    const prefix = pattern.slice(0, star);
    const suffix = pattern.slice(star + 1);
    if (key.length >= pattern.length && key.startsWith(prefix) && key.endsWith(suffix)) {
      if (map[pattern] === null) return null;
      const target = exportTarget(map[pattern]);
      return target ? target.replace(/\*/g, key.slice(prefix.length, key.length - suffix.length)) : undefined;
    }
  }
  return undefined;
}

const DEP_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

/** A resolver for one snapshot. Never follows imports out of the repository; bare imports become externals. */
export function createJsResolver(ctx: ResolveContext): (fromFile: string, specifier: string) => Resolution {
  const resolver = new ResolverFactory({
    tsconfig: "auto",
    extensions: [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
    extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"], ".mjs": [".mts", ".mjs"], ".cjs": [".cts", ".cjs"] },
    conditionNames: ["import", "require", "node", "default"],
    mainFields: ["module", "main"],
  });
  const manifests = (ctx.paths ?? []).filter((f) => (f === "package.json" || f.endsWith("/package.json")) && !f.split("/").includes("node_modules"));
  const workspaces = workspacePackages(ctx.root, ctx.paths ? manifests : scanManifests(ctx.root));
  const declared = new Set<string>(workspaces.keys());
  const npmDeclared = new Set<string>();
  const manifestJson = new Map<string, any>();
  for (const file of manifests) {
    const json = readJson(path.join(ctx.root, file));
    manifestJson.set(file, json);
    for (const field of DEP_FIELDS)
      for (const [dep, spec] of Object.entries<unknown>(json?.[field] ?? {})) {
        declared.add(dep);
        if (typeof spec !== "string" || !spec.startsWith("workspace:")) npmDeclared.add(dep);
      }
  }
  const typesName = (name: string) => `@types/${name.startsWith("@") ? name.slice(1).replace("/", "__") : name}`;
  const isKnownPackage = (specifier: string): boolean => {
    const name = externalName(specifier);
    return manifests.length === 0 || /^[a-z][a-z0-9+.-]*:/i.test(specifier) || declared.has(name) || declared.has(typesName(name));
  };

  const ambientExact = new Set<string>();
  const ambientWild: Array<{ pattern: string; prefix: string; suffix: string }> = [];
  for (const f of ctx.paths ?? []) {
    if (!/\.d\.[mc]?ts$/.test(f) || f.split("/").includes("node_modules")) continue;
    let text: string;
    try {
      text = fs.readFileSync(path.join(ctx.root, f), "utf8");
    } catch {
      continue;
    }
    if (!text.includes("declare module") || parseSync(f, text).module.hasModuleSyntax) continue; // a module's declare blocks augment, they do not declare
    for (const m of text.matchAll(/declare\s+module\s+(['"])(.*?)\1/g)) {
      if (m[2] === "*") continue;
      const star = m[2]!.indexOf("*");
      if (star < 0) ambientExact.add(m[2]!);
      else ambientWild.push({ pattern: m[2]!, prefix: m[2]!.slice(0, star), suffix: m[2]!.slice(star + 1) });
    }
  }
  const isAmbient = (specifier: string): boolean =>
    ambientExact.has(specifier) ||
    ambientWild.some((x) => specifier.length >= x.pattern.length - 1 && specifier.startsWith(x.prefix) && specifier.endsWith(x.suffix));
  const isExternal = (specifier: string): boolean => isKnownPackage(specifier) || isAmbient(specifier);

  const selfDir = (fromFile: string, name: string): string | undefined => {
    for (let d = path.posix.dirname(fromFile); ; d = path.posix.dirname(d)) {
      const manifest = d === "." ? "package.json" : `${d}/package.json`;
      if (manifestJson.has(manifest)) {
        const json = manifestJson.get(manifest);
        return json?.name === name && json.exports !== undefined ? (d === "." ? "" : d) : undefined;
      }
      if (d === ".") return undefined;
    }
  };
  const unknown = (specifier: string): Resolution => ({ kind: "unresolved", reason: `unknown package or alias "${externalName(specifier)}"` });

  const lowerPaths = new Map<string, string>();
  for (const p of ctx.paths ?? []) lowerPaths.set(p.toLowerCase(), p);
  const pathSet = new Set(ctx.paths ?? []);
  const DECL = /^(.*)\.d\.([mc]?)ts$/;
  const RUNTIME: Record<string, string[]> = { "": [".js", ".jsx", ".mjs", ".cjs"], m: [".mjs", ".js", ".jsx", ".cjs"], c: [".cjs", ".js", ".jsx", ".mjs"] };

  /** The package a path inside node_modules belongs to, when the repository declares it. */
  const fromNodeModules = (rel: string): Resolution => {
    const parts = rel.split("/");
    const tail = parts.slice(parts.lastIndexOf("node_modules") + 1);
    const name = externalName(tail.join("/"));
    return rel.startsWith("../") || tail.length === 0 || !isExternal(name)
      ? { kind: "unresolved", reason: "resolves outside the repository" }
      : { kind: "external", name };
  };

  const classify = (abs: string, specifier: string, bare: boolean): Resolution => {
    const rel = path.relative(ctx.root, abs).split(path.sep).join("/");
    if (rel.startsWith("../") || path.isAbsolute(rel) || rel.split("/").includes("node_modules"))
      return !bare
        ? { kind: "unresolved", reason: "resolves outside the repository" }
        : specifier.startsWith("#")
          ? fromNodeModules(rel)
          : isExternal(specifier)
            ? { kind: "external", name: externalName(specifier) }
            : unknown(specifier);
    if (ctx.files.has(rel)) return { kind: "internal", path: rel };
    const decl = rel.match(DECL);
    if (decl) {
      const sibling = RUNTIME[decl[2]!]!.map((ext) => decl[1] + ext).find((f) => ctx.files.has(f));
      if (sibling) return { kind: "internal", path: sibling };
    }
    if (ctx.paths && !pathSet.has(rel)) {
      const real = lowerPaths.get(rel.toLowerCase());
      if (real)
        return { kind: "unresolved", reason: `case mismatch: imports "${rel}" but the file is "${real}" (breaks on case-sensitive filesystems)` };
    }
    return { kind: "asset", path: rel }; // JSON, CSS, declaration files, or code excluded from analysis
  };

  const internalAt = (pkgDir: string, request: string, specifier: string): Resolution | null => {
    const hit = resolver.sync(pkgDir, request).path;
    const r = hit ? classify(hit, specifier, true) : null;
    return r?.kind === "internal" ? r : null;
  };

  const compilerOptionsCache = new Map<string, any>();

  /** A build-output target such as ./dist/x.d.ts mapped back to the package's sources through tsconfig outDir/rootDir. */
  const fromBuildOutput = (pkgDir: string, target: string, specifier: string): Resolution | null => {
    let compilerOptions = compilerOptionsCache.get(pkgDir);
    if (!compilerOptions) compilerOptionsCache.set(pkgDir, (compilerOptions = readJson(path.join(pkgDir, "tsconfig.json"))?.compilerOptions ?? {}));
    const norm = (p: string) => p.replace(/^\.\//, "").replace(/\/+$/, "");
    const pairs: [string, string][] =
      typeof compilerOptions.outDir === "string"
        ? [[norm(compilerOptions.outDir), norm(compilerOptions.rootDir ?? "src")]]
        : [["dist", "src"], ["lib", "src"], ["build", "src"]];
    const rel = norm(target);
    for (const [out, root] of pairs) {
      if (!rel.startsWith(`${out}/`)) continue;
      const stem = `${root}/${rel.slice(out.length + 1)}`.replace(/\.d\.[mc]?ts$/, "").replace(/\.[cm]?[jt]sx?$/, "");
      const r = internalAt(pkgDir, `./${stem}`, specifier);
      if (r) return r;
    }
    return null;
  };

  /** A workspace package import resolves to the package's sources: exports, source/types/module/main, then src/index. */
  const fromWorkspace = (fromFile: string, specifier: string): Resolution | null => {
    const name = externalName(specifier);
    const workspaceDir = workspaces.get(name);
    const dir = workspaceDir ?? selfDir(fromFile, name);
    if (dir === undefined) return null;
    const pkgDir = path.join(ctx.root, dir);
    const sub = specifier.slice(name.length).replace(/^\//, "");
    const pkg = manifestJson.get(dir ? `${dir}/package.json` : "package.json") ?? readJson(path.join(pkgDir, "package.json")) ?? {};
    const target = exportsEntry(pkg.exports, sub);
    if (target === null) return { kind: "unresolved", reason: `package ${name} does not export "${specifier}"` };
    if (target) {
      const r = internalAt(pkgDir, `./${target.replace(/^\.\//, "")}`, specifier) ?? fromBuildOutput(pkgDir, target, specifier);
      if (r) return r;
    }
    const candidates = sub ? [sub, `src/${sub}`] : [pkg.source, pkg.types, pkg.typings, pkg.module, pkg.main, "src/index", "index"];
    for (const c of candidates) {
      if (typeof c !== "string") continue;
      const r = internalAt(pkgDir, `./${c.replace(/^\.\//, "")}`, specifier);
      if (r) return r;
    }
    const general = resolver.resolveFileSync(path.join(ctx.root, fromFile), specifier).path;
    const viaPaths = general ? classify(general, specifier, true) : null;
    if (viaPaths?.kind === "internal") return viaPaths;
    if (workspaceDir === undefined) return null;
    if (npmDeclared.has(name)) return { kind: "external", name };
    return { kind: "unresolved", reason: `workspace package ${name} has no source entry for "${specifier}"` };
  };

  const cache = new Map<string, Resolution>();
  const ownerCache = new Map<string, string>();
  const resolveUncached = (fromFile: string, raw: string): Resolution => {
    const specifier = raw.includes("?") && !raw.startsWith("?") ? raw.slice(0, raw.indexOf("?")) : raw;
    if (isBuiltin(specifier)) return { kind: "external", name: specifier.startsWith("node:") ? specifier : `node:${specifier}` };
    const bare = !specifier.startsWith(".") && !specifier.startsWith("/");
    if (bare) {
      const ws = fromWorkspace(fromFile, specifier);
      if (ws) return ws;
    }
    const res = resolver.resolveFileSync(path.join(ctx.root, fromFile), specifier);
    if (res.path) return classify(res.path, specifier, bare);
    if (!bare) return { kind: "unresolved", reason: res.error ?? "not found" };
    if (specifier.startsWith("#")) return { kind: "unresolved", reason: `could not resolve "${specifier}" through package.json "imports"` };
    return isExternal(specifier) ? { kind: "external", name: externalName(specifier) } : unknown(specifier);
  };

  return (fromFile, raw) => {
    const abs = path.join(ctx.root, fromFile);
    let owner = ownerCache.get(fromFile);
    if (owner === undefined) ownerCache.set(fromFile, (owner = resolver.findTsconfigSync(abs)?.tsconfigFilePaths[0] ?? ""));
    const key = `${owner}\0${path.posix.dirname(fromFile)}\0${raw}`;
    let r = cache.get(key);
    if (!r) cache.set(key, (r = resolveUncached(fromFile, raw)));
    return r;
  };
}
