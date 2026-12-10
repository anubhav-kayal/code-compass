/**
 * Spike: how much of the internal module graph does an oxc-parser + oxc-resolver engine recover,
 * versus the TypeScript-compiler ground truth used in parser-accuracy.ts?
 *
 *   OXC_DIR=<dir with node_modules/oxc-parser and oxc-resolver> npx tsx spike-oxc-edges.ts <fixture>...
 */
import fs from "fs";
import path from "path";
import { createRequire } from "module";
import { detectLanguagesInRepo } from "../../../../server/src/pipelines/ingestion/detectLanguages";
import { tsTruth } from "./parser-accuracy";

const req = createRequire(path.join(process.env.OXC_DIR || process.cwd(), "noop.js"));
const { parseSync, Visitor } = req("oxc-parser");
const { ResolverFactory } = req("oxc-resolver");

(async () => {
for (const root of process.argv.slice(2).map((p) => path.resolve(p))) {
  const { files } = await detectLanguagesInRepo(root);
  const rels = files.filter((f) => f.language === "typescript" || f.language === "javascript").map((f) => f.filePath);
  const fileSet = new Set(rels);
  const tsconfig = fs.existsSync(path.join(root, "tsconfig.json")) ? { configFile: path.join(root, "tsconfig.json"), references: "auto" } : undefined;
  const resolver = new ResolverFactory({
    tsconfig,
    extensions: [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
    extensionAlias: { ".js": [".ts", ".tsx", ".js"], ".mjs": [".mts", ".mjs"] },
    conditionNames: ["import", "require", "node", "default"],
    mainFields: ["types", "module", "main"],
  });
  const t0 = performance.now();
  const edges = new Map<string, Set<string>>();
  let parseErrors = 0;
  for (const rel of rels) {
    const abs = path.join(root, rel);
    const r = parseSync(rel, fs.readFileSync(abs, "utf8"));
    if (r.errors.length) parseErrors++;
    const specs = new Set<string>();
    for (const i of r.module.staticImports) specs.add(i.moduleRequest.value);
    for (const e of r.module.staticExports) for (const x of e.entries) if (x.moduleRequest) specs.add(x.moduleRequest.value);
    new Visitor({
      ImportExpression(n: any) { if (n.source?.type === "Literal" && typeof n.source.value === "string") specs.add(n.source.value); },
      CallExpression(n: any) {
        if (n.callee?.type === "Identifier" && n.callee.name === "require" && n.arguments?.[0]?.type === "Literal") specs.add(n.arguments[0].value);
      },
    }).visit(r.program);
    const out = new Set<string>();
    for (const s of specs) {
      const res = resolver.sync(path.dirname(abs), s);
      if (!res.path || res.path.includes("/node_modules/")) continue;
      const target = path.relative(root, res.path).split(path.sep).join("/");
      if (fileSet.has(target) && target !== rel) out.add(target);
    }
    edges.set(rel, out);
  }
  const ms = Math.round(performance.now() - t0);
  const truth = tsTruth(root, rels);
  let tp = 0, fp = 0, fn = 0;
  const fpS: string[] = [], fnS: string[] = [];
  for (const rel of rels) {
    const t = new Set(truth[rel]?.internal || []), o = edges.get(rel) || new Set();
    for (const x of o) t.has(x) ? tp++ : (fp++, fpS.length < 5 && fpS.push(`${rel} -> ${x}`));
    for (const x of t) if (!o.has(x)) (fn++, fnS.length < 5 && fnS.push(`${rel} -> ${x}`));
  }
  const res = { fixture: path.basename(root), files: rels.length, parseErrors, parseAndResolveMs: ms, tp, fp, fn,
    precision: +(tp / (tp + fp || 1)).toFixed(3), recall: +(tp / (tp + fn || 1)).toFixed(3), fpSamples: fpS, fnSamples: fnS };
  console.log(JSON.stringify(res));
}
})();
