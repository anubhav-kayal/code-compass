import { describe, expect, it } from "vitest";
import type { CheckReport } from "@code-compass/core";
import { renderCheckMarkdown, renderCheckTerminal, renderDiffTerminal } from "../src/terminal.js";
import { edge, kyReversal, report } from "./fixtures.js";

const plain = { color: false };

describe("renderDiffTerminal", () => {
  it("shows the reversal first, with the file:line and the import statement", () => {
    const out = renderDiffTerminal(kyReversal, plain);
    expect(out).toContain("Layering reversal  source/errors → source/utils");
    expect(out).toContain("source/utils already depends on source/errors (2 edges)");
    expect(out).toContain("source/errors/ForceRetryError.ts:2 → source/utils/is.ts");
    expect(out).toContain("import {isError} from '../utils/is.js';");
    expect(out).toContain("30 likely affected tests");
    expect(out).not.toContain("\u001b[");
  });

  it("notes moved files", () => {
    const out = renderDiffTerminal(report({ structural: true, moved: [{ from: "old/a.ts", to: "new/a.ts" }] }), plain);
    expect(out).toContain("1 file moved (edges compared after the move): old/a.ts → new/a.ts");
  });

  it("marks packages used only by tests", () => {
    const first = { from: "test/a.test.ts", name: "vitest", span: { line: 1, column: 1, text: "" } };
    const out = renderDiffTerminal(report({ structural: true, externals: { added: [{ name: "vitest", uses: 1, testOnly: true, first }], removed: [] } }), plain);
    expect(out).toContain("vitest (1 import, first in test/a.test.ts:1) (tests/stories only)");
  });

  it("says so when nothing structural changed", () => {
    expect(renderDiffTerminal(report(), plain)).toContain("No structural changes.");
  });

  it("reports cycles, packages and unresolved imports", () => {
    const out = renderDiffTerminal(report({
      structural: true,
      cycles: [{ edge: edge("c.ts", "a.ts", 7), path: ["c.ts", "a.ts", "c.ts"], kind: "new", clusterSize: 0 }],
      externals: { added: [{ name: "zod", uses: 1, first: { from: "a.ts", name: "zod", span: { line: 1, column: 1, text: "" } } }], removed: [] },
      unresolved: [{ from: "src/a.ts", specifier: "./gone", reason: "not found", span: { line: 9, column: 1, text: "" } }],
    }), plain);
    expect(out).toContain("New cycle  c.ts → a.ts → c.ts");
    expect(out).toContain("closed at c.ts:7");
    expect(out).toContain("New package  zod");
    expect(out).toContain("Unresolved  ./gone in src/a.ts:9 (not found)");
  });

  it("colours output only when asked", () => {
    expect(renderDiffTerminal(kyReversal, { color: true })).toContain("\u001b[");
  });
});

const check: CheckReport = {
  snapshot: { ref: "WORKTREE", commit: null },
  stats: { modules: 12, imports: 30, internal: 20, external: 10, unresolved: 1, ms: 9 },
  cycles: [["a.ts", "b.ts", "c.ts"], ["x.ts", "y.ts"]],
  unresolved: [{ from: "a.ts", specifier: "./gone", reason: "not found", span: { line: 2, column: 1, text: "" } }],
  parseErrors: [{ file: "bad.ts", messages: ["Unexpected token"] }],
};

describe("check renderers", () => {
  it("summarise cycles, unresolved imports and parse errors in the terminal", () => {
    const out = renderCheckTerminal(check, plain);
    expect(out).toContain("12 modules · 20 resolved · 1 unresolved · 10 external · 9 ms");
    expect(out).toContain("2 cycle clusters");
    expect(out).toContain("3 modules: a.ts, b.ts, c.ts");
    expect(out).toContain("Unresolved  ./gone in a.ts:2 (not found)");
    expect(out).toContain("Parse error  bad.ts: Unexpected token");
  });

  it("and in markdown", () => {
    const md = renderCheckMarkdown(check);
    expect(md).toContain("### 🧭 Code Compass check: 2 cycle clusters · 1 unresolved import");
    expect(md).toContain("- 3 modules: `a.ts`, `b.ts`, `c.ts`");
  });
});
