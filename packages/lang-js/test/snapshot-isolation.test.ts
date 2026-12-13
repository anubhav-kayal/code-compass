import { describe, expect, it } from "vitest";
import { runDiff } from "@code-compass/core";
import { jsPlugin } from "@code-compass/lang-js";
import { commit, makeRepo } from "../../core/test/helpers.js";

describe("snapshot isolation", () => {
  it("resolves the base snapshot with its own tsconfig, not the working tree's", () => {
    const { dir, first } = makeRepo({ "src/a.ts": 'import { b } from "@lib/b";\nconsole.log(b);\n', "lib/b.ts": "export const b = 1;\n" });
    const second = commit(dir, { "tsconfig.json": JSON.stringify({ compilerOptions: { baseUrl: ".", paths: { "@lib/*": ["lib/*"] } } }) });
    const report = runDiff({ cwd: dir, base: first, head: second, plugins: [jsPlugin] });
    expect(report.added.map((e) => `${e.from} -> ${e.to}`)).toContain("src/a.ts -> lib/b.ts");
  });
});
