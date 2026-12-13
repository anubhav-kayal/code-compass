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

/** Workspace package name → repository-relative directory, from package.json workspaces and pnpm-workspace.yaml. */
function workspacePackages(root: string): Map<string, string> {
  const manifest = readJson(path.join(root, "package.json"));
  const patterns: string[] = Array.isArray(manifest?.workspaces) ? manifest.workspaces : (manifest?.workspaces?.packages ?? []);
  const pnpm = path.join(root, "pnpm-workspace.yaml");
  if (fs.existsSync(pnpm))
    for (const m of fs.readFileSync(pnpm, "utf8").matchAll(/^\s*-\s*['"]?([^'"#\n]+?)['"]?\s*$/gm)) patterns.push(m[1]!);
  const dirs = new Set<string>();
  for (const pattern of patterns) {
    if (pattern.startsWith("!")) continue;
    const star = pattern.match(/^(.*?)\/\*{1,2}$/);
    if (!star) dirs.add(pattern.replace(/\/$/, ""));
    else
      for (const entry of fs.readdirSync(path.join(root, star[1]!), { withFileTypes: true }).filter((d) => d.isDirectory()))
        dirs.add(`${star[1]}/${entry.name}`);
  }
  const out = new Map<string, string>();
  for (const dir of dirs) {
    const name = readJson(path.join(root, dir, "package.json"))?.name;
    if (typeof name === "string") out.set(name, dir);
  }
  return out;
}

/** A resolver for one snapshot. Never follows imports out of the repository; bare imports become externals. */
export function createJsResolver(ctx: ResolveContext): (fromFile: string, specifier: string) => Resolution {
  const resolver = new ResolverFactory({
    tsconfig: "auto",
    extensions: [".ts", ".tsx", ".mts", ".cts", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
    extensionAlias: { ".js": [".ts", ".tsx", ".js", ".jsx"], ".mjs": [".mts", ".mjs"], ".cjs": [".cts", ".cjs"] },
    conditionNames: ["import", "require", "node", "default"],
    mainFields: ["module", "main"],
  });
  const workspaces = workspacePackages(ctx.root);

  const classify = (abs: string, specifier: string, bare: boolean): Resolution => {
    const rel = path.relative(ctx.root, abs).split(path.sep).join("/");
    if (rel.startsWith("../") || path.isAbsolute(rel) || rel.split("/").includes("node_modules"))
      return bare ? { kind: "external", name: externalName(specifier) } : { kind: "unresolved", reason: "resolves outside the repository" };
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
    return bare ? { kind: "external", name: externalName(specifier) } : { kind: "unresolved", reason: res.error ?? "not found" };
  };
}
