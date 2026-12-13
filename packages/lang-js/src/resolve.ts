import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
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

const globToRegExp = (glob: string): RegExp => {
  let out = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (glob.startsWith("**/", i)) (out += "(?:.*/)?"), (i += 2);
    else if (glob.startsWith("**", i)) (out += ".*"), (i += 1);
    else if (c === "*") out += "[^/]*";
    else out += c.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${out}$`);
};

const normalisePattern = (p: string): string => p.trim().replace(/^\.\//, "").replace(/\/+$/, "");

/** Items of the top-level `packages:` list in pnpm-workspace.yaml. */
function pnpmPatterns(text: string): string[] {
  const out: string[] = [];
  let inPackages = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(#.*)?$/.test(line)) continue;
    if (/^\S/.test(line)) {
      inPackages = /^packages\s*:/.test(line);
      continue;
    }
    const m = inPackages && line.match(/^\s*-\s*(?:"([^"]*)"|'([^']*)'|([^#]*?))\s*(?:#.*)?$/);
    const item = m && (m[1] ?? m[2] ?? m[3]);
    if (item) out.push(item);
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
  const include: RegExp[] = [];
  const exclude: RegExp[] = [];
  for (const raw of patterns) {
    if (typeof raw !== "string") continue;
    const negated = raw.startsWith("!");
    const glob = normalisePattern(negated ? raw.slice(1) : raw);
    if (glob) (negated ? exclude : include).push(globToRegExp(glob));
  }
  const out = new Map<string, string>();
  for (const file of manifests) {
    const dir = path.posix.dirname(file);
    if (dir === "." || !include.some((r) => r.test(dir)) || exclude.some((r) => r.test(dir))) continue;
    const name = readJson(path.join(root, file))?.name;
    if (typeof name === "string") out.set(name, dir);
  }
  return out;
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
  for (const file of manifests) for (const field of DEP_FIELDS) for (const dep of Object.keys(readJson(path.join(ctx.root, file))?.[field] ?? {})) declared.add(dep);
  const isKnownPackage = (specifier: string): boolean =>
    manifests.length === 0 || /^[a-z][a-z0-9+.-]*:/i.test(specifier) || declared.has(externalName(specifier));
  const unknown = (specifier: string): Resolution => ({ kind: "unresolved", reason: `unknown package or alias "${externalName(specifier)}"` });

  const classify = (abs: string, specifier: string, bare: boolean): Resolution => {
    const rel = path.relative(ctx.root, abs).split(path.sep).join("/");
    if (rel.startsWith("../") || path.isAbsolute(rel) || rel.split("/").includes("node_modules"))
      return !bare
        ? { kind: "unresolved", reason: "resolves outside the repository" }
        : isKnownPackage(specifier)
          ? { kind: "external", name: externalName(specifier) }
          : unknown(specifier);
    if (ctx.files.has(rel)) return { kind: "internal", path: rel };
    return { kind: "asset", path: rel }; // JSON, CSS, declaration files, or code excluded from analysis
  };

  /** A workspace package import resolves to the package's sources: source/types/module/main, then src/index. */
  const fromWorkspace = (specifier: string): Resolution | null => {
    const name = externalName(specifier);
    const dir = workspaces.get(name);
    if (dir === undefined) return null;
    const pkgDir = path.join(ctx.root, dir);
    const sub = specifier.slice(name.length).replace(/^\//, "");
    const pkg = readJson(path.join(pkgDir, "package.json")) ?? {};
    const candidates = sub ? [sub, `src/${sub}`] : [pkg.source, pkg.types, pkg.typings, pkg.module, pkg.main, "src/index", "index"];
    for (const c of candidates) {
      if (typeof c !== "string") continue;
      const hit = resolver.sync(pkgDir, `./${c.replace(/^\.\//, "")}`).path;
      if (hit) {
        const r = classify(hit, specifier, true);
        if (r.kind === "internal") return r;
      }
    }
    return { kind: "unresolved", reason: `workspace package ${name} has no source entry for "${specifier}"` };
  };

  return (fromFile, specifier) => {
    if (isBuiltin(specifier)) return { kind: "external", name: specifier.startsWith("node:") ? specifier : `node:${specifier}` };
    const bare = !specifier.startsWith(".") && !specifier.startsWith("/");
    if (bare) {
      const ws = fromWorkspace(specifier);
      if (ws) return ws;
    }
    const res = resolver.resolveFileSync(path.join(ctx.root, fromFile), specifier);
    if (res.path) return classify(res.path, specifier, bare);
    if (!bare) return { kind: "unresolved", reason: res.error ?? "not found" };
    return isKnownPackage(specifier) ? { kind: "external", name: externalName(specifier) } : unknown(specifier);
  };
}
