import { describe, expect, it } from "vitest";
import { renderDiffMarkdown } from "../src/markdown.js";
import { edge, kyReversal, report } from "./fixtures.js";

describe("renderDiffMarkdown", () => {
  it("says plainly when nothing structural changed", () => {
    const md = renderDiffMarkdown(report());
    expect(md.split("\n")[0]).toBe("### 🧭 Code Compass: no structural changes");
  });

  it("leads with the reversal, explained in one sentence, with its evidence", () => {
    const md = renderDiffMarkdown(kyReversal);
    expect(md).toContain("### 🧭 Code Compass: 1 layering reversal · 1 new dependency");
    expect(md).toContain("**`source/errors` now depends on `source/utils`, but `source/utils` already depends on `source/errors`** (folder cycle)");
    expect(md).toContain("| ⚠️ reversal | `source/errors/ForceRetryError.ts` → `source/utils/is.ts` | `ForceRetryError.ts:2` `import {isError} from '../utils/is.js';` |");
    expect(md).toContain("<details><summary>Existing reverse edges (2)</summary>");
    expect(md).toContain("<details><summary>Likely affected tests (30)</summary>");
  });

  it("notes moved files, listing the first three", () => {
    const moved = ["a", "b", "c", "d"].map((n) => ({ from: `old/${n}.ts`, to: `new/${n}.ts` }));
    const md = renderDiffMarkdown(report({ structural: true, moved }));
    expect(md).toContain("4 files moved (edges compared after the move): `old/a.ts` → `new/a.ts`, `old/b.ts` → `new/b.ts`, `old/c.ts` → `new/c.ts`, …");
  });

  it("marks packages used only by tests", () => {
    const first = { from: "test/a.test.ts", name: "vitest", span: { line: 1, column: 1, text: "" } };
    const md = renderDiffMarkdown(report({ structural: true, externals: { added: [{ name: "vitest", uses: 1, testOnly: true, first }], removed: [] } }));
    expect(md).toContain("`vitest` (1 import, first in `a.test.ts:1`) (tests/stories only)");
  });

  it("links evidence to the head commit when a blob URL is given", () => {
    const md = renderDiffMarkdown(kyReversal, { blobUrl: "https://github.com/o/r/blob" });
    expect(md).toContain("[`ForceRetryError.ts:2`](https://github.com/o/r/blob/7f0137d000000000000000000000000000000000/source/errors/ForceRetryError.ts#L2)");
    // reverse edges exist at the base, so they link to the merge-base commit
    expect(md).toContain("[`body.ts:3`](https://github.com/o/r/blob/1111111111111111111111111111111111111111/source/utils/body.ts#L3)");
  });

  it("keeps table cells intact when evidence contains pipes or backticks", () => {
    const e = edge("a/x.ts", "b/y.ts", 4, "const t = `${a}` || require('../b/y')");
    const md = renderDiffMarkdown(report({ structural: true, added: [e], areaEdges: [{ edge: e, fromFolder: "a", toFolder: "b" }] }));
    expect(md).toContain("`` const t = `${a}` \\|\\| require('../b/y') ``");
  });

  it("describes new cycles and cycles that grow an existing cluster", () => {
    const md = renderDiffMarkdown(report({
      structural: true,
      cycles: [
        { edge: edge("c.ts", "a.ts"), path: ["c.ts", "a.ts", "b.ts", "c.ts"], kind: "new", clusterSize: 0 },
        { edge: edge("x.ts", "y.ts"), path: ["x.ts", "y.ts", "x.ts"], kind: "extends-existing", clusterSize: 53 },
      ],
    }));
    expect(md).toContain("1 new cycle");
    expect(md).toContain("**New cycle:** `c.ts` → `a.ts` → `b.ts` → `c.ts`");
    expect(md).toContain("Extends an existing cycle cluster of 53 modules: `x.ts` → `y.ts` → `x.ts`");
  });

  it("lists new packages, hub edges, removed dependencies and unresolved imports", () => {
    const md = renderDiffMarkdown(report({
      structural: true,
      externals: { added: [{ name: "zod", uses: 2, first: { from: "src/a.ts", name: "zod", span: { line: 3, column: 1, text: "import { z } from 'zod'" } } }], removed: ["lodash"] },
      hubEdges: [{ edge: edge("src/new.ts", "src/core/index.ts"), fanIn: 41 }],
      removed: [edge("src/a.ts", "src/b.ts")],
      unresolved: [{ from: "src/a.ts", specifier: "./gone", reason: "not found", span: { line: 9, column: 1, text: "import './gone'" } }],
    }));
    expect(md).toContain("`zod` (2 imports, first in `a.ts:3`)");
    expect(md).toContain("No longer imported: `lodash`");
    expect(md).toContain("`src/new.ts` → `src/core/index.ts` (41 importers)");
    expect(md).toContain("<details><summary>Removed dependencies (1)</summary>");
    expect(md).toContain("`./gone` in `a.ts:9`: not found");
  });

  it("caps long lists and reports how many were left out", () => {
    const md = renderDiffMarkdown(report({ structural: true, affectedTests: Array.from({ length: 70 }, (_, i) => `t/${i}.test.ts`) }));
    expect(md).toContain("…and 20 more");
  });

  it("ends with resolution stats", () => {
    expect(renderDiffMarkdown(kyReversal)).toMatch(/Resolution: 254 resolved · 0 unresolved · 99 files · 215 ms/);
  });
});
