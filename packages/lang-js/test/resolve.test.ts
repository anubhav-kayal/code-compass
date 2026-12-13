import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createJsResolver, externalName } from "@code-compass/lang-js";

function project(files: Record<string, string>) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-js-")));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  const sources = new Set(Object.keys(files).filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !f.endsWith(".d.ts") && !f.includes("node_modules/")));
  return createJsResolver({ root, files: sources, paths: Object.keys(files).sort() });
}

describe("createJsResolver", () => {
  it("maps NodeNext .js specifiers to TypeScript sources and resolves directory indexes", () => {
    const resolve = project({ "src/a.ts": "", "src/util/is.ts": "", "src/lib/index.ts": "" });
    expect(resolve("src/a.ts", "./util/is.js")).toEqual({ kind: "internal", path: "src/util/is.ts" });
    expect(resolve("src/a.ts", "./lib")).toEqual({ kind: "internal", path: "src/lib/index.ts" });
  });

  it("applies the tsconfig paths of the importing file, including nested tsconfigs", () => {
    const resolve = project({
      "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
      "src/a.ts": "",
      "src/lib/db.ts": "",
      "apps/web/tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "~/*": ["app/*"] } } }),
      "apps/web/app/page.ts": "",
      "apps/web/app/ui.ts": "",
    });
    expect(resolve("src/a.ts", "@/lib/db")).toEqual({ kind: "internal", path: "src/lib/db.ts" });
    expect(resolve("apps/web/app/page.ts", "~/ui")).toEqual({ kind: "internal", path: "apps/web/app/ui.ts" });
  });

  it("resolves workspace packages to their sources without node_modules", () => {
    const resolve = project({
      "package.json": JSON.stringify({ private: true, workspaces: ["packages/*"] }),
      "packages/core/package.json": JSON.stringify({ name: "@acme/core", main: "src/index.ts" }),
      "packages/core/src/index.ts": "",
      "packages/core/src/deep.ts": "",
      "packages/app/src/main.ts": "",
    });
    expect(resolve("packages/app/src/main.ts", "@acme/core")).toEqual({ kind: "internal", path: "packages/core/src/index.ts" });
    expect(resolve("packages/app/src/main.ts", "@acme/core/src/deep")).toEqual({ kind: "internal", path: "packages/core/src/deep.ts" });
  });

  it("treats packages and Node built-ins as externals, normalised to the package name", () => {
    const resolve = project({ "a.ts": "", "node_modules/left-pad/index.js": "", "node_modules/left-pad/package.json": "{}" });
    expect(resolve("a.ts", "left-pad")).toEqual({ kind: "external", name: "left-pad" });
    expect(resolve("a.ts", "lodash/fp")).toEqual({ kind: "external", name: "lodash" });
    expect(resolve("a.ts", "node:fs")).toEqual({ kind: "external", name: "node:fs" });
    expect(resolve("a.ts", "path")).toEqual({ kind: "external", name: "node:path" });
  });

  it("reports bundler-only aliases as unresolved, not as external packages", () => {
    const resolve = project({ "package.json": JSON.stringify({ dependencies: { react: "1" } }), "src/a.ts": "" });
    expect(resolve("src/a.ts", "@/components/x")).toEqual({ kind: "unresolved", reason: 'unknown package or alias "@/components"' });
    expect(resolve("src/a.ts", "mystery/sub")).toEqual({ kind: "unresolved", reason: 'unknown package or alias "mystery"' });
  });

  it("treats declared dependencies, URL-scheme specifiers and manifest-less repos as externals", () => {
    const resolve = project({
      "package.json": JSON.stringify({ devDependencies: { vitest: "1" } }),
      "web/package.json": JSON.stringify({ dependencies: { react: "1" }, peerDependencies: { vue: "3" }, optionalDependencies: { fsevents: "2" } }),
      "src/a.ts": "",
    });
    expect(resolve("src/a.ts", "react/jsx-runtime")).toEqual({ kind: "external", name: "react" });
    expect(resolve("src/a.ts", "vitest")).toEqual({ kind: "external", name: "vitest" });
    expect(resolve("src/a.ts", "vue")).toEqual({ kind: "external", name: "vue" });
    expect(resolve("src/a.ts", "fsevents")).toEqual({ kind: "external", name: "fsevents" });
    expect(resolve("src/a.ts", "virtual:pwa-register")).toEqual({ kind: "external", name: "virtual:pwa-register" });
    expect(resolve("src/a.ts", "cloudflare:workers")).toEqual({ kind: "external", name: "cloudflare:workers" });
    const bare = project({ "a.ts": "" });
    expect(bare("a.ts", "anything/at/all")).toEqual({ kind: "external", name: "anything" });
  });

  it("does not let an installed node_modules make an undeclared package external", () => {
    const nm = { "node_modules/hoisted/package.json": "{}", "node_modules/hoisted/index.js": "", "src/a.ts": "" };
    const undeclared = project({ "package.json": JSON.stringify({ dependencies: { other: "1" } }), ...nm });
    expect(undeclared("src/a.ts", "hoisted")).toEqual({ kind: "unresolved", reason: 'unknown package or alias "hoisted"' });
    const declared = project({ "package.json": JSON.stringify({ dependencies: { hoisted: "1" } }), ...nm });
    expect(declared("src/a.ts", "hoisted")).toEqual({ kind: "external", name: "hoisted" });
  });

  it("honours jsconfig.json paths", () => {
    const resolve = project({
      "jsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@/*": ["src/*"] } } }),
      "src/a.js": "",
      "src/b.js": "",
    });
    expect(resolve("src/a.js", "@/b")).toEqual({ kind: "internal", path: "src/b.js" });
  });

  it("labels non-code files as assets and reports missing files as unresolved", () => {
    const resolve = project({ "a.ts": "", "data.json": "{}" });
    expect(resolve("a.ts", "./data.json")).toEqual({ kind: "asset", path: "data.json" });
    expect(resolve("a.ts", "./missing")).toMatchObject({ kind: "unresolved" });
  });
});

describe("ambient modules, shadowed names and self-reference", () => {
  const manifest = JSON.stringify({ dependencies: { react: "1" } });

  it("treats modules declared in .d.ts files as external, wildcards included", () => {
    const resolve = project({
      "package.json": manifest,
      "typings/vscode.d.ts": "declare module 'vscode' {}\ndeclare module \"vs/css!*\" {}\n",
      "src/a.ts": "",
    });
    expect(resolve("src/a.ts", "vscode")).toEqual({ kind: "external", name: "vscode" });
    expect(resolve("src/a.ts", "vs/css!./x")).toEqual({ kind: "external", name: "vs/css!*" });
    expect(resolve("src/a.ts", "other")).toMatchObject({ kind: "unresolved" });
  });

  it("treats packages with an @types declaration as known", () => {
    const resolve = project({
      "package.json": JSON.stringify({ devDependencies: { "@types/foo": "1", "@types/a__b": "1" } }),
      "src/a.ts": "",
    });
    expect(resolve("src/a.ts", "foo/sub")).toEqual({ kind: "external", name: "foo" });
    expect(resolve("src/a.ts", "@a/b")).toEqual({ kind: "external", name: "@a/b" });
  });

  it("falls back to the npm package when a workspace package of the same name has no source entry", () => {
    const resolve = project({
      "package.json": JSON.stringify({ workspaces: ["extensions/*"], devDependencies: { gulp: "^4.0.0" } }),
      "extensions/gulp/package.json": JSON.stringify({ name: "gulp" }),
      "build/a.ts": "",
    });
    expect(resolve("build/a.ts", "gulp")).toEqual({ kind: "external", name: "gulp" });
  });

  it("resolves a package importing its own name through its exports map", () => {
    const resolve = project({
      "package.json": JSON.stringify({ name: "pkg", exports: { ".": "./index.js", "./sub": "./lib/sub.js" } }),
      "index.js": "",
      "lib/sub.js": "",
      "examples/a.js": "",
    });
    expect(resolve("examples/a.js", "pkg")).toEqual({ kind: "internal", path: "index.js" });
    expect(resolve("examples/a.js", "pkg/sub")).toEqual({ kind: "internal", path: "lib/sub.js" });
  });

  it("maps a self-referenced build output back to sources, and ignores packages without exports", () => {
    const resolve = project({
      "package.json": JSON.stringify({ name: "pkg", dependencies: { react: "1" }, exports: "./dist/main.js" }),
      "src/main.ts": "",
      "examples/a.ts": "",
      "tools/package.json": JSON.stringify({ name: "tools" }),
      "tools/b.ts": "",
    });
    expect(resolve("examples/a.ts", "pkg")).toEqual({ kind: "internal", path: "src/main.ts" });
    expect(resolve("tools/b.ts", "tools")).toMatchObject({ kind: "unresolved" });
  });
});

describe("workspace discovery", () => {
  const manifest = (name: string) => JSON.stringify({ name, main: "index.ts" });

  it("does not throw when a pattern names a missing folder", () => {
    const resolve = project({
      "package.json": JSON.stringify({ workspaces: ["missing/*", "packages/*"] }),
      "packages/x/package.json": manifest("@w/x"),
      "packages/x/index.ts": "",
      "a.ts": "",
    });
    expect(resolve("a.ts", "@w/x")).toEqual({ kind: "internal", path: "packages/x/index.ts" });
  });

  it("matches nested globs and ** patterns", () => {
    const resolve = project({
      "package.json": JSON.stringify({ workspaces: ["apps/*/packages/*", "libs/**"] }),
      "apps/web/packages/ui/package.json": manifest("@w/ui"),
      "apps/web/packages/ui/index.ts": "",
      "libs/a/b/package.json": manifest("@w/deep"),
      "libs/a/b/index.ts": "",
      "a.ts": "",
    });
    expect(resolve("a.ts", "@w/ui")).toEqual({ kind: "internal", path: "apps/web/packages/ui/index.ts" });
    expect(resolve("a.ts", "@w/deep")).toEqual({ kind: "internal", path: "libs/a/b/index.ts" });
  });

  it("excludes ! patterns and accepts plain paths with ./", () => {
    const resolve = project({
      "package.json": JSON.stringify({ workspaces: ["./packages/*", "!packages/legacy", "./tools/cli"] }),
      "packages/legacy/package.json": manifest("@w/legacy"),
      "packages/legacy/index.ts": "",
      "tools/cli/package.json": manifest("@w/cli"),
      "tools/cli/index.ts": "",
      "a.ts": "",
    });
    expect(resolve("a.ts", "@w/legacy")).toMatchObject({ kind: "unresolved" });
    expect(resolve("a.ts", "@w/cli")).toEqual({ kind: "internal", path: "tools/cli/index.ts" });
  });

  it("reads only the packages: list of pnpm-workspace.yaml", () => {
    const resolve = project({
      "package.json": JSON.stringify({ name: "root" }),
      "pnpm-workspace.yaml": "packages:\n  - 'pkgs/*' # main\n  - \"!pkgs/old\"\nonlyBuiltDependencies:\n  - esbuild\n  - other/*\n",
      "pkgs/a/package.json": manifest("@w/a"),
      "pkgs/a/index.ts": "",
      "pkgs/old/package.json": manifest("@w/old"),
      "pkgs/old/index.ts": "",
      "other/z/package.json": manifest("@w/z"),
      "other/z/index.ts": "",
      "a.ts": "",
    });
    expect(resolve("a.ts", "@w/a")).toEqual({ kind: "internal", path: "pkgs/a/index.ts" });
    expect(resolve("a.ts", "@w/old")).toMatchObject({ kind: "unresolved" });
    expect(resolve("a.ts", "@w/z")).toMatchObject({ kind: "unresolved" });
  });
});

describe("workspace exports", () => {
  const ws = (extra: Record<string, string>) =>
    project({ "package.json": JSON.stringify({ workspaces: ["packages/*"] }), "app/main.ts": "", ...extra });

  it("resolves subpaths and the root through the exports map", () => {
    const resolve = ws({
      "packages/lib/package.json": JSON.stringify({
        name: "@w/lib",
        exports: { ".": { types: "./x.d.ts", import: "./src/root.ts" }, "./feature": { default: "./src/feature/main.ts" } },
      }),
      "packages/lib/src/root.ts": "",
      "packages/lib/src/feature/main.ts": "",
    });
    expect(resolve("app/main.ts", "@w/lib")).toEqual({ kind: "internal", path: "packages/lib/src/root.ts" });
    expect(resolve("app/main.ts", "@w/lib/feature")).toEqual({ kind: "internal", path: "packages/lib/src/feature/main.ts" });
  });

  it("supports exports sugar and prefers the source condition", () => {
    const resolve = ws({
      "packages/a/package.json": JSON.stringify({ name: "@w/a", exports: "./src/a.ts" }),
      "packages/a/src/a.ts": "",
      "packages/b/package.json": JSON.stringify({ name: "@w/b", exports: { import: "./dist/b.js", source: "./src/b.ts" } }),
      "packages/b/src/b.ts": "",
    });
    expect(resolve("app/main.ts", "@w/a")).toEqual({ kind: "internal", path: "packages/a/src/a.ts" });
    expect(resolve("app/main.ts", "@w/b")).toEqual({ kind: "internal", path: "packages/b/src/b.ts" });
  });

  it("maps build output back to sources through tsconfig outDir and rootDir", () => {
    const resolve = ws({
      "packages/lib/package.json": JSON.stringify({ name: "@w/lib", exports: { ".": "./dist/index.js", "./util": { types: "./dist/util.d.ts" } } }),
      "packages/lib/tsconfig.json": JSON.stringify({ compilerOptions: { outDir: "dist", rootDir: "src" } }),
      "packages/lib/src/index.ts": "",
      "packages/lib/src/util.ts": "",
    });
    expect(resolve("app/main.ts", "@w/lib")).toEqual({ kind: "internal", path: "packages/lib/src/index.ts" });
    expect(resolve("app/main.ts", "@w/lib/util")).toEqual({ kind: "internal", path: "packages/lib/src/util.ts" });
  });

  it("defaults dist to src without a tsconfig, and supports wildcard patterns", () => {
    const resolve = ws({
      "packages/lib/package.json": JSON.stringify({ name: "@w/lib", exports: { ".": "./dist/index.js", "./*": "./src/*.ts" } }),
      "packages/lib/src/index.ts": "",
      "packages/lib/src/deep/x.ts": "",
    });
    expect(resolve("app/main.ts", "@w/lib")).toEqual({ kind: "internal", path: "packages/lib/src/index.ts" });
    expect(resolve("app/main.ts", "@w/lib/deep/x")).toEqual({ kind: "internal", path: "packages/lib/src/deep/x.ts" });
  });

  it("falls back to tsconfig paths when the package has no source entry", () => {
    const resolve = ws({
      "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@w/lib": ["packages/lib/lib/entry.ts"] } } }),
      "packages/lib/package.json": JSON.stringify({ name: "@w/lib", exports: "./nothing.js" }),
      "packages/lib/lib/entry.ts": "",
    });
    expect(resolve("app/main.ts", "@w/lib")).toEqual({ kind: "internal", path: "packages/lib/lib/entry.ts" });
  });
});

describe("resolver edge cases", () => {
  it("prefers the runtime file beside a declaration file", () => {
    const resolve = project({ "lib/a.js": "", "lib/foo.js": "", "lib/foo.d.ts": "", "lib/bar.d.ts": "" });
    expect(resolve("lib/a.js", "./foo")).toEqual({ kind: "internal", path: "lib/foo.js" });
    expect(resolve("lib/a.js", "./bar")).toEqual({ kind: "asset", path: "lib/bar.d.ts" });
  });

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc-case-"));
  fs.writeFileSync(path.join(dir, "x.txt"), "");
  const caseInsensitive = fs.existsSync(path.join(dir, "X.txt"));
  it.skipIf(!caseInsensitive)("reports a case mismatch instead of silently resolving", () => {
    const resolve = project({ "src/a.ts": "", "src/foo.ts": "" });
    expect(resolve("src/a.ts", "./Foo")).toEqual({
      kind: "unresolved",
      reason: 'case mismatch: imports "src/Foo.ts" but the file is "src/foo.ts" (breaks on case-sensitive filesystems)',
    });
  });

  it("ignores Vite query suffixes", () => {
    const resolve = project({ "src/a.ts": "", "src/worker.ts": "", "src/i.svg": "" });
    expect(resolve("src/a.ts", "./worker.ts?worker")).toEqual({ kind: "internal", path: "src/worker.ts" });
    expect(resolve("src/a.ts", "./i.svg?raw")).toEqual({ kind: "asset", path: "src/i.svg" });
  });

  it("resolves package.json imports and reports missing entries", () => {
    const resolve = project({
      "package.json": JSON.stringify({ imports: { "#util": "./src/util.ts" } }),
      "src/a.ts": "",
      "src/util.ts": "",
    });
    expect(resolve("src/a.ts", "#util")).toEqual({ kind: "internal", path: "src/util.ts" });
    expect(resolve("src/a.ts", "#nope")).toEqual({ kind: "unresolved", reason: 'no package.json "imports" entry for "#nope"' });
  });
});

describe("externalName", () => {
  it("keeps scope and package, drops subpaths", () => {
    expect(externalName("@scope/pkg/sub/path")).toBe("@scope/pkg");
    expect(externalName("pkg/sub")).toBe("pkg");
  });
});

describe("jsPlugin.matches", () => {
  it("accepts JS/TS sources and skips declaration files", async () => {
    const { jsPlugin } = await import("@code-compass/lang-js");
    expect(["a.ts", "b.tsx", "c.mjs", "d.cjs", "e.jsx"].every(jsPlugin.matches)).toBe(true);
    expect(["a.d.ts", "b.d.mts", "c.json", "d.css"].some(jsPlugin.matches)).toBe(false);
  });
});
