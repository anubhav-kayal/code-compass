// Adversarial long-line timing check for the current regex parser (SEC-8). Usage: npx tsx redos-check.ts <N>
import fs from "fs"; import path from "path";
import { parseFiles } from "../../../../server/src/pipelines/ast-parser/parser";
import { extractFunctionCalls } from "../../../../server/src/pipelines/graph-builder/relationshipExtractor";
const dir = path.join(require("os").tmpdir(), "cc-redos"); fs.mkdirSync(dir, { recursive: true });
const N = Number(process.argv[2] || 20000);
const cases: Record<string, string> = {
  arrowNoArrow: "const a = " + "(x ".repeat(N),
  methodNoBrace: "class A {\n  " + "static ".repeat(N) + "m(a): " + "x".repeat(N) + "\n}",
  namedImport: "import { " + "a, ".repeat(N) + " from 'x'",
  callSpam: "function f() {\n" + "a(".repeat(N) + "\n}",
  pyFrom: "from x import " + "a, ".repeat(N),
  longString: "function f() {\n const s = '" + "{".repeat(N) + "';\n}",
};
(async () => { for (const [name, content] of Object.entries(cases)) {
  const ext = name.startsWith("py") ? ".py" : ".ts"; const p = path.join(dir, name + ext); fs.writeFileSync(p, content);
  const t0 = performance.now();
  const parsed = await parseFiles([{ filePath: name + ext, absolutePath: p, language: ext === ".py" ? "python" : "typescript" }]);
  extractFunctionCalls(parsed);
  console.log(name, N, Math.round(performance.now() - t0) + "ms", "symbols=" + parsed[0].symbols.length);
}
})();
