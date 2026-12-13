/**
 * Accuracy harness (docs/planning/13). For each pinned fixture repository:
 *   1. module-edge precision and recall of the engine's raw resolution (barrel attribution off) against
 *      two independent oracles: the TypeScript compiler (nearest tsconfig per file) and esbuild's resolver;
 *   2. acceptance diffs on known commits (e.g. ky 7f0137d has exactly one layering reversal).
 *
 * Usage: npm run build && npm run accuracy [-- --all | <fixture>...]
 * Fixtures are cloned (blobless) into .fixtures/ on first use. CC_FIXTURES=<dir> uses another folder.
 * Fixtures flagged "slow" run only when named or with --all. Triage lists go to docs/planning/evidence/raw/.
 * Exits 1 when TypeScript-oracle precision or recall drops below 0.995 or an acceptance case fails.
 * The esbuild numbers are reported, not gated.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import * as esbuild from "esbuild";
import ts from "typescript";
import { buildModuleGraph, runDiff, workingTreeSnapshot } from "@code-compass/core";
import type { ModuleEdge } from "@code-compass/core";
import { jsPlugin } from "@code-compass/lang-js";

interface Fixture { url: string; sha: string; slow?: boolean; acceptance: Array<{ commit: string; expect: string; edge?: string }> }
type Oracle = Map<string, string>;

const root = path.resolve(import.meta.dirname, "..");
const fixtures: Record<string, Fixture> = JSON.parse(fs.readFileSync(path.join(root, "scripts/fixtures.json"), "utf8"));
const dir = process.env.CC_FIXTURES ?? path.join(root, ".fixtures");
const out = path.join(root, "docs/planning/evidence/raw");
const MIN = 0.995;
const LIST_CAP = Number(process.env.CC_LIST_CAP ?? 200);
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-C", cwd, "-c", "filter.lfs.process=", "-c", "filter.lfs.smudge=", "-c", "filter.lfs.required=false", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
const posix = (repo: string, abs: string) => path.relative(repo, abs).split(path.sep).join("/");

function checkout(name: string, f: Fixture): string {
  const repo = path.join(dir, name);
  if (!fs.existsSync(path.join(repo, ".git"))) {
    fs.mkdirSync(dir, { recursive: true });
    execFileSync("git", ["clone", "-q", "--filter=blob:none", "--no-checkout", f.url, repo], { stdio: "inherit" });
  }
  git(repo, "checkout", "-q", "--detach", "--force", f.sha);
  return repo;
}

interface Project { options: ts.CompilerOptions; host: ts.CompilerHost; cache: ts.ModuleResolutionCache }

/** Internal module edges (edge key to the specifier) according to the TypeScript compiler, one project per nearest config. */
function tsOracle(repo: string, modules: string[]): Oracle {
  const projects = new Map<string, Project>();
  const dirConfig = new Map<string, string | null>();
  const nearest = (start: string, names: string[]): string | null => {
    for (let d = start; ; d = path.dirname(d)) {
      for (const n of names) if (fs.existsSync(path.join(d, n))) return path.join(d, n);
      if (d === repo || !d.startsWith(repo)) return null;
    }
  };
  const configFor = (d: string): string | null => {
    if (dirConfig.has(d)) return dirConfig.get(d)!;
    const found = nearest(d, ["tsconfig.json"]) ?? nearest(d, ["jsconfig.json"]);
    dirConfig.set(d, found);
    return found;
  };
  const projectFor = (cfgPath: string | null): Project => {
    const key = cfgPath ?? "";
    let p = projects.get(key);
    if (!p) {
      let options: ts.CompilerOptions = { allowJs: true, moduleResolution: ts.ModuleResolutionKind.Node10 };
      if (cfgPath) {
        const cfg = ts.readConfigFile(cfgPath, ts.sys.readFile);
        options = { ...ts.parseJsonConfigFileContent(cfg.config ?? {}, ts.sys, path.dirname(cfgPath)).options, allowJs: true };
      }
      const host = ts.createCompilerHost(options);
      p = { options, host, cache: ts.createModuleResolutionCache(repo, (f) => f, options) };
      projects.set(key, p);
    }
    return p;
  };
  const known = new Set(modules);
  const edges: Oracle = new Map();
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
    if (!specs.length) continue;
    const project = projectFor(configFor(path.dirname(abs)));
    for (const spec of specs) {
      const r = ts.resolveModuleName(spec, abs, project.options, project.host, project.cache).resolvedModule;
      if (!r || r.isExternalLibraryImport) continue;
      const target = posix(repo, r.resolvedFileName);
      const key = `${rel}>${target}`;
      if (known.has(target) && target !== rel && !edges.has(key)) edges.set(key, spec);
    }
  }
  return edges;
}

/** Internal module edges (edge key to the specifier) as esbuild resolves them. Nothing beyond the entry files is parsed. */
async function esbuildOracle(repo: string, modules: string[]): Promise<{ edges: Oracle; errors: number }> {
  const known = new Set(modules);
  const edges: Oracle = new Map();
  const guard = { recorder: true };
  const recorder: esbuild.Plugin = {
    name: "recorder",
    setup(build) {
      build.onResolve({ filter: /.*/ }, async (args) => {
        if (args.kind === "entry-point" || args.pluginData === guard) return undefined;
        const r = await build.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: guard });
        if (!r.errors.length && r.namespace === "file" && !r.external) {
          const to = posix(repo, r.path);
          const from = posix(repo, args.importer);
          const key = `${from}>${to}`;
          if (known.has(to) && known.has(from) && from !== to && !edges.has(key)) edges.set(key, args.path);
        }
        return { path: args.path, external: true };
      });
    },
  };
  let errors = 0;
  try {
    const r = await esbuild.build({
      entryPoints: modules.map((m) => path.join(repo, m)),
      bundle: true,
      write: false,
      metafile: false,
      logLevel: "silent",
      platform: "node",
      outdir: path.join(repo, ".esbuild-out"),
      absWorkingDir: repo,
      plugins: [recorder],
    });
    errors = r.errors.length;
  } catch (e) {
    errors = (e as esbuild.BuildFailure).errors?.length ?? 1;
  }
  return { edges, errors };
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

interface Score { precision: number; recall: number; engineOnly: number; oracleOnly: number }

function score(engine: Map<string, ModuleEdge>, oracle: Oracle): Score & { fp: string[]; fn: string[] } {
  const fp = [...engine.keys()].filter((e) => !oracle.has(e));
  const fn = [...oracle.keys()].filter((e) => !engine.has(e));
  const tp = engine.size - fp.length;
  return { precision: tp / (engine.size || 1), recall: tp / (oracle.size || 1), engineOnly: fp.length, oracleOnly: fn.length, fp, fn };
}

const all = process.argv.includes("--all");
const requested = process.argv.slice(2).filter((a) => a !== "--all");
const names = requested.length ? requested : Object.keys(fixtures).filter((n) => all || !fixtures[n]!.slow);
let failed = false;
fs.mkdirSync(out, { recursive: true });
console.log("fixture            modules  engine  | TS oracle P / R      | esbuild P / R        | time");
for (const name of names) {
  const f = fixtures[name];
  if (!f) throw new Error(`Unknown fixture ${name}. Known: ${Object.keys(fixtures).join(", ")}`);
  const repo = checkout(name, f);
  const snapshot = workingTreeSnapshot(repo);
  const t0 = performance.now();
  const g = buildModuleGraph(snapshot, [jsPlugin], { attributeBarrels: false });
  const engineMs = Math.round(performance.now() - t0);
  const engine = new Map(g.edges.map((e) => [`${e.from}>${e.to}`, e]));
  const resolve = jsPlugin.createResolver({ root: repo, files: new Set(g.modules), paths: snapshot.files });

  const t1 = performance.now();
  const truth = tsOracle(repo, g.modules);
  const tsMs = Math.round(performance.now() - t1);
  const t2 = performance.now();
  const rt = await esbuildOracle(repo, g.modules);
  const esMs = Math.round(performance.now() - t2);

  const sTs = score(engine, truth);
  const sEs = score(engine, rt.edges);
  const ok = sTs.precision >= MIN && sTs.recall >= MIN;
  failed ||= !ok;

  const describeEngine = (key: string) => {
    const e = engine.get(key)!;
    return { edge: key, specifier: e.specifier, kind: e.kind, typeOnly: e.typeOnly };
  };
  const describeOracle = (key: string, o: Oracle) => {
    const [from, to] = key.split(">") as [string, string];
    const spec = o.get(key)!;
    const r = resolve(from, spec);
    return { edge: key, specifier: spec, engineResolution: r.kind === "internal" || r.kind === "asset" ? `${r.kind}:${r.path}` : r.kind === "external" ? `external:${r.name}` : `unresolved:${r.reason}`, target: to };
  };
  const section = (s: ReturnType<typeof score>, o: Oracle) => ({
    edges: o.size, precision: s.precision, recall: s.recall, engineOnlyCount: s.engineOnly, oracleOnlyCount: s.oracleOnly,
    engineOnly: s.fp.slice(0, LIST_CAP).map(describeEngine),
    oracleOnly: s.fn.slice(0, LIST_CAP).map((k) => describeOracle(k, o)),
  });
  fs.writeFileSync(path.join(out, `accuracy-${name}.json`), `${JSON.stringify({
    fixture: name, sha: f.sha, modules: g.modules.length, engineEdges: engine.size, parseErrors: g.parseErrors.length, listCap: LIST_CAP,
    ms: { engine: engineMs, tsOracle: tsMs, esbuildOracle: esMs },
    ts: section(sTs, truth),
    esbuild: { ...section(sEs, rt.edges), buildErrors: rt.errors },
  }, null, 2)}\n`);

  const pr = (s: Score) => `${s.precision.toFixed(3)} / ${s.recall.toFixed(3)}`;
  console.log(`${ok ? "ok  " : "FAIL"} ${name.padEnd(14)} ${String(g.modules.length).padStart(7)} ${String(engine.size).padStart(7)}  | ${pr(sTs).padEnd(20)} | ${pr(sEs).padEnd(20)} | engine ${engineMs} ms, ts ${tsMs} ms, esbuild ${esMs} ms (${rt.errors} errors)`);
  for (const c of f.acceptance) {
    const problem = accept(repo, c);
    failed ||= !!problem;
    console.log(`${problem ? "FAIL" : "ok  "} ${name.padEnd(14)} ${c.commit} ${c.expect}${problem ? `: ${problem}` : ""}`);
  }
}
process.exitCode = failed ? 1 : 0;
