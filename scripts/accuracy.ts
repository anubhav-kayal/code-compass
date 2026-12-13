/**
 * Accuracy harness (docs/planning/13). For each pinned fixture repository:
 *   1. module-edge precision and recall of the engine's raw resolution (barrel attribution off) against
 *      the TypeScript compiler (ts.resolveModuleName with the repository's tsconfig);
 *   2. acceptance diffs on known commits (e.g. ky 7f0137d has exactly one layering reversal).
 *
 * Usage: npm run build && npm run accuracy [-- <fixture>...]
 * Fixtures are cloned (blobless) into .fixtures/ on first use. CC_FIXTURES=<dir> uses another folder.
 * Exits 1 when precision or recall drops below 0.995 or an acceptance case fails.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import { buildModuleGraph, runDiff, workingTreeSnapshot } from "@code-compass/core";
import { jsPlugin } from "@code-compass/lang-js";

interface Fixture { url: string; sha: string; acceptance: Array<{ commit: string; expect: string; edge?: string }> }

const root = path.resolve(import.meta.dirname, "..");
const fixtures: Record<string, Fixture> = JSON.parse(fs.readFileSync(path.join(root, "scripts/fixtures.json"), "utf8"));
const dir = process.env.CC_FIXTURES ?? path.join(root, ".fixtures");
const MIN = 0.995;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function checkout(name: string, f: Fixture): string {
  const repo = path.join(dir, name);
  if (!fs.existsSync(path.join(repo, ".git"))) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("git", ["clone", "-q", "--filter=blob:none", "--no-checkout", f.url, repo], { stdio: "inherit" });
  }
  git(repo, "checkout", "-q", "--detach", "--force", f.sha);
  return repo;
}

/** Internal module edges according to the TypeScript compiler. */
function oracleEdges(repo: string, modules: string[]): Set<string> {
  const cfgPath = ts.findConfigFile(repo, ts.sys.fileExists, "tsconfig.json");
  let options: ts.CompilerOptions = { allowJs: true, moduleResolution: ts.ModuleResolutionKind.Node10 };
  if (cfgPath?.startsWith(repo)) {
    const cfg = ts.readConfigFile(cfgPath, ts.sys.readFile);
    options = { ...ts.parseJsonConfigFileContent(cfg.config, ts.sys, path.dirname(cfgPath)).options, allowJs: true };
  }
  const host = ts.createCompilerHost(options);
  const known = new Set(modules);
  const edges = new Set<string>();
  for (const rel of modules) {
    const abs = path.join(repo, rel);
    const sf = ts.createSourceFile(abs, fs.readFileSync(abs, "utf8"), ts.ScriptTarget.Latest, true);
    const specs: string[] = [];
    const visit = (n: ts.Node): void => {
      if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) specs.push(n.moduleSpecifier.text);
      else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteral(n.moduleReference.expression)) specs.push(n.moduleReference.expression.text);
      else if (ts.isCallExpression(n) && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0]!)
        && ((ts.isIdentifier(n.expression) && n.expression.text === "require") || n.expression.kind === ts.SyntaxKind.ImportKeyword))
        specs.push((n.arguments[0] as ts.StringLiteral).text);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    for (const spec of specs) {
      const r = ts.resolveModuleName(spec, abs, options, host).resolvedModule;
      if (!r || r.isExternalLibraryImport) continue;
      const target = path.relative(repo, r.resolvedFileName).split(path.sep).join("/");
      if (known.has(target) && target !== rel) edges.add(`${rel}>${target}`);
    }
  }
  return edges;
}

function accept(repo: string, c: Fixture["acceptance"][number]): string | null {
  const r = runDiff({ cwd: repo, base: `${c.commit}^`, head: c.commit, plugins: [jsPlugin] });
  if (c.expect === "one-reversal") {
    const got = r.reversals.map((x) => `${x.edge.from}>${x.edge.to}`);
    return got.length === 1 && got[0] === c.edge ? null : `expected one reversal ${c.edge}, got [${got.join(", ")}]`;
  }
  if (c.expect === "extends-existing-only") {
    const kinds = r.cycles.map((x) => `${x.kind}(${x.clusterSize})`);
    return kinds.length > 0 && r.cycles.every((x) => x.kind === "extends-existing") ? null : `expected only extends-existing cycles, got [${kinds.join(", ")}]`;
  }
  return `unknown expectation ${c.expect}`;
}

const names = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(fixtures);
let failed = false;
for (const name of names) {
  const f = fixtures[name];
  if (!f) throw new Error(`Unknown fixture ${name}. Known: ${Object.keys(fixtures).join(", ")}`);
  const repo = checkout(name, f);
  const t0 = performance.now();
  const g = buildModuleGraph(workingTreeSnapshot(repo), [jsPlugin], { attributeBarrels: false });
  const ms = Math.round(performance.now() - t0);
  const engine = new Set(g.edges.map((e) => `${e.from}>${e.to}`));
  const truth = oracleEdges(repo, g.modules);
  const fp = [...engine].filter((e) => !truth.has(e));
  const fn = [...truth].filter((e) => !engine.has(e));
  const tp = engine.size - fp.length;
  const precision = tp / (engine.size || 1);
  const recall = tp / (truth.size || 1);
  const ok = precision >= MIN && recall >= MIN;
  failed ||= !ok;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(8)} files ${g.modules.length} · edges ${engine.size} · P ${precision.toFixed(3)} R ${recall.toFixed(3)} · ${ms} ms`);
  for (const e of [...fp.slice(0, 5).map((x) => `  extra   ${x}`), ...fn.slice(0, 5).map((x) => `  missing ${x}`)]) console.log(e);
  for (const c of f.acceptance) {
    const problem = accept(repo, c);
    failed ||= !!problem;
    console.log(`${problem ? "FAIL" : "ok  "} ${name.padEnd(8)} ${c.commit} ${c.expect}${problem ? `: ${problem}` : ""}`);
  }
}
process.exitCode = failed ? 1 : 0;
