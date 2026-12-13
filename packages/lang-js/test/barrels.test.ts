import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildModuleGraph, type Snapshot } from "@code-compass/core";
import { jsPlugin } from "@code-compass/lang-js";

function graphOf(files: Record<string, string>, opts?: { attributeBarrels?: boolean }) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-barrel-")));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), text);
  }
  const snap: Snapshot = { label: "t", root, commit: null, files: Object.keys(files).sort(), read: (f) => files[f] ?? null };
  return buildModuleGraph(snap, [jsPlugin], opts);
}
const from = (g: ReturnType<typeof graphOf>, file: string) =>
  g.edges.filter((e) => e.from === file).map((e) => (e.via ? `${e.to} via ${e.via.join(",")}` : e.to));

describe("barrel attribution", () => {
  it("attributes a named import to the module that declares it", () => {
    const g = graphOf({ "a.ts": `import { useAuth } from "./lib";`, "lib/index.ts": `export { useAuth } from "./auth";`, "lib/auth.ts": `export function useAuth() {}` });
    expect(from(g, "a.ts")).toEqual(["lib/auth.ts via lib/index.ts"]);
    expect(from(g, "lib/index.ts")).toEqual(["lib/auth.ts"]); // the barrel still depends on what it re-exports
  });

  it("follows export * chains and renames", () => {
    const g = graphOf({
      "a.ts": `import { deep, renamed } from "./lib";`,
      "lib/index.ts": `export * from "./inner";\nexport { orig as renamed } from "./r";`,
      "lib/inner/index.ts": `export * from "./x";`,
      "lib/inner/x.ts": `export const deep = 1;`,
      "lib/r.ts": `export const orig = 2;`,
    });
    expect(from(g, "a.ts")).toEqual(["lib/inner/x.ts via lib/index.ts,lib/inner/index.ts", "lib/r.ts via lib/index.ts"]);
  });

  it("keeps names declared in the barrel itself, and namespace imports, on the barrel", () => {
    const g = graphOf({
      "a.ts": `import { local, far } from "./lib";`,
      "b.ts": `import * as lib from "./lib";`,
      "lib/index.ts": `export const local = 1;\nexport { far } from "./far";`,
      "lib/far.ts": `export const far = 2;`,
    });
    expect(from(g, "a.ts")).toEqual(["lib/far.ts via lib/index.ts", "lib/index.ts"]);
    expect(from(g, "b.ts")).toEqual(["lib/index.ts"]);
  });

  it("resolves default and namespace re-exports to their module", () => {
    const g = graphOf({
      "a.ts": `import { Foo, ns } from "./lib";`,
      "lib/index.ts": `export { default as Foo } from "./foo";\nexport * as ns from "./m";`,
      "lib/foo.ts": `export default class Foo {}`,
      "lib/m.ts": `export const x = 1;`,
    });
    expect(from(g, "a.ts")).toEqual(["lib/foo.ts via lib/index.ts", "lib/m.ts via lib/index.ts"]);
  });

  it("stops at re-export cycles and keeps the import on the barrel", () => {
    const g = graphOf({ "a.ts": `import { nowhere } from "./p";`, "p.ts": `export * from "./q";`, "q.ts": `export * from "./p";` });
    expect(from(g, "a.ts")).toEqual(["p.ts"]);
  });

  it("keeps type-only imports type-only after attribution", () => {
    const g = graphOf({ "a.ts": `import type { T } from "./lib";`, "lib/index.ts": `export type { T } from "./t";`, "lib/t.ts": `export type T = number;` });
    expect(g.edges.find((e) => e.from === "a.ts")).toMatchObject({ to: "lib/t.ts", typeOnly: true });
  });

  it("attributes inline type names as type-only edges and the rest as runtime", () => {
    const g = graphOf({
      "a.ts": `import { type A, b } from "./lib";`,
      "lib/index.ts": `export { A } from "./a";\nexport { b } from "./b";`,
      "lib/a.ts": `export type A = 1;`,
      "lib/b.ts": `export const b = 1;`,
    });
    expect(g.edges.filter((e) => e.from === "a.ts").map((e) => [e.to, e.typeOnly])).toEqual([["lib/a.ts", true], ["lib/b.ts", false]]);
  });

  it("keeps one runtime edge for a mixed import from a non-barrel", () => {
    const g = graphOf({ "a.ts": `import { type A, b } from "./x";`, "x.ts": `export type A = 1;\nexport const b = 1;` });
    expect(g.edges.filter((e) => e.from === "a.ts").map((e) => [e.to, e.typeOnly])).toEqual([["x.ts", false]]);
  });

  it("can be turned off, to measure raw resolution against a compiler oracle", () => {
    const g = graphOf({ "a.ts": `import { useAuth } from "./lib";`, "lib/index.ts": `export { useAuth } from "./auth";`, "lib/auth.ts": `export function useAuth() {}` }, { attributeBarrels: false });
    expect(from(g, "a.ts")).toEqual(["lib/index.ts"]);
  });
});
