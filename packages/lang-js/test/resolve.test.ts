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
  return createJsResolver({ root, files: sources });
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

  it("labels non-code files as assets and reports missing files as unresolved", () => {
    const resolve = project({ "a.ts": "", "data.json": "{}" });
    expect(resolve("a.ts", "./data.json")).toEqual({ kind: "asset", path: "data.json" });
    expect(resolve("a.ts", "./missing")).toMatchObject({ kind: "unresolved" });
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
