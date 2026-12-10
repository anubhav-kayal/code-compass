/**
 * Stage breakdown for the spike engine on one working tree: list, read, parse (oxc), resolve (oxc-resolver),
 * and the memory high-water mark. Used for the baseline in 11-performance-scalability-plan.md.
 *
 *   OXC_DIR=<dir with oxc installed> npx tsx bench-engine.ts <repo-dir>
 */
import fs from "fs";
import path from "path";
import { execFileSync } from "child_process";
import { createRequire } from "module";

const req = createRequire(path.join(process.env.OXC_DIR || process.cwd(), "noop.js"));
const { parseSync } = req("oxc-parser");
const { ResolverFactory } = req("oxc-resolver");
const root = fs.realpathSync(process.argv[2]);
const t = () => performance.now();
let peak = 0; const sample = () => (peak = Math.max(peak, process.memoryUsage().rss));

let t0 = t();
const files = execFileSync("git", ["-C", root, "ls-files"], { encoding: "utf8", maxBuffer: 1 << 28 }).split("\n")
  .filter((f) => /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(f) && !f.includes("node_modules/") && !f.endsWith(".d.ts"));
const listMs = t() - t0;

t0 = t(); const sources = files.map((f) => fs.readFileSync(path.join(root, f), "utf8")); const readMs = t() - t0; sample();
const bytes = sources.reduce((n, s) => n + s.length, 0);

t0 = t();
const specs: string[][] = [];
let parseErrors = 0;
sources.forEach((src, i) => {
  const r = parseSync(files[i], src);
  if (r.errors.length) parseErrors++;
  specs.push([...r.module.staticImports.map((x: any) => x.moduleRequest.value),
    ...r.module.staticExports.flatMap((e: any) => e.entries.filter((x: any) => x.moduleRequest).map((x: any) => x.moduleRequest.value))]);
  if (i % 500 === 0) sample();
});
const parseMs = t() - t0; sample();

const tsconfig = fs.existsSync(path.join(root, "tsconfig.json")) ? { configFile: path.join(root, "tsconfig.json"), references: "auto" } : undefined;
const resolver = new ResolverFactory({ tsconfig, extensions: [".ts", ".tsx", ".d.ts", ".js", ".jsx", ".mjs", ".cjs", ".json"],
  extensionAlias: { ".js": [".ts", ".tsx", ".js"] }, conditionNames: ["import", "require", "node", "default"] });
t0 = t();
let resolved = 0, total = 0;
files.forEach((f, i) => { for (const s of specs[i]) { total++; if (resolver.sync(path.dirname(path.join(root, f)), s).path) resolved++; } });
const resolveMs = t() - t0; sample();

console.log(JSON.stringify({ repo: path.basename(root), files: files.length, mbSource: +(bytes / 1048576).toFixed(1), parseErrors, specifiers: total, resolved,
  listMs: Math.round(listMs), readMs: Math.round(readMs), parseMs: Math.round(parseMs), resolveMs: Math.round(resolveMs),
  parseFilesPerSec: Math.round(files.length / (parseMs / 1000)), peakRssMB: Math.round(peak / 1048576) }));
