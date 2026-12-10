/**
 * Parser / resolver / chunker accuracy harness for the CURRENT Code Compass
 * pipeline (no databases, no LLM). Run from the repo root:
 *
 *   npx tsx docs/planning/evidence/scripts/parser-accuracy.ts <fixture_dir> [...]
 *
 * Ground truth: TypeScript compiler API (JS/TS), `python3 -I` + ast (Python),
 * go/parser (Go) — see truth_python.py and truth_go.go next to this file.
 * Writes one JSON report per fixture to docs/planning/evidence/raw/.
 */
import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import ts from "typescript";
import { detectLanguagesInRepo } from "../../../../server/src/pipelines/ingestion/detectLanguages";
import { parseFiles, ParsedFile } from "../../../../server/src/pipelines/ast-parser/parser";
import { ImportResolver } from "../../../../server/src/pipelines/graph-builder/resolveImports";
import { chunkCode } from "../../../../server/src/pipelines/chunker/chunkCode";
import { extractFunctionCalls } from "../../../../server/src/pipelines/graph-builder/relationshipExtractor";

const SCRIPTS = __dirname;
const RAW = path.resolve(SCRIPTS, "../raw");

type Sym = { name: string; kind: string; line: number; endLine?: number };
type Truth = Record<string, { symbols: Sym[]; imports: { source: string; line: number; tags?: string[] }[]; internal: string[]; error?: string }>;

const pr = (tp: number, fp: number, fn: number) => ({
  tp, fp, fn,
  precision: tp + fp ? +(tp / (tp + fp)).toFixed(3) : null,
  recall: tp + fn ? +(tp / (tp + fn)).toFixed(3) : null,
});

// ---------------- JS/TS ground truth via the TypeScript compiler API -----------------
function loadTsOptions(root: string): ts.CompilerOptions {
  const cfgPath = ts.findConfigFile(root, ts.sys.fileExists, "tsconfig.json");
  const base: ts.CompilerOptions = { allowJs: true, moduleResolution: ts.ModuleResolutionKind.Node10, baseUrl: undefined };
  if (!cfgPath || !cfgPath.startsWith(root)) return base;
  const cfg = ts.readConfigFile(cfgPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(cfg.config, ts.sys, path.dirname(cfgPath));
  return { ...parsed.options, allowJs: true };
}

export function tsTruth(root: string, files: string[]): Truth {
  const options = loadTsOptions(root);
  const host = ts.createCompilerHost(options);
  const fileSet = new Set(files);
  const out: Truth = {};
  for (const rel of files) {
    const abs = path.join(root, rel);
    const text = fs.readFileSync(abs, "utf8");
    const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true, rel.endsWith("x") ? ts.ScriptKind.TSX : undefined);
    const line = (pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;
    const symbols: Sym[] = [];
    const imports: { source: string; line: number; tags: string[] }[] = [];
    const add = (name: ts.Node | undefined, kind: string, node: ts.Node) => {
      if (name && (ts.isIdentifier(name) || ts.isPrivateIdentifier(name) || ts.isStringLiteral(name)))
        symbols.push({ name: name.text, kind, line: line(name.getStart(sf)), endLine: line(node.end) });
    };
    const visit = (n: ts.Node) => {
      if (ts.isFunctionDeclaration(n)) add(n.name, "function", n);
      else if (ts.isClassDeclaration(n)) add(n.name, "class", n);
      else if (ts.isMethodDeclaration(n) || ts.isGetAccessor(n) || ts.isSetAccessor(n)) add(n.name, "method", n);
      else if (ts.isConstructorDeclaration(n)) symbols.push({ name: "constructor", kind: "method", line: line(n.getStart(sf)), endLine: line(n.end) });
      else if (ts.isPropertyDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) add(n.name, "method", n);
      else if (ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) add(n.name, "function", n);
      else if (ts.isInterfaceDeclaration(n) || ts.isTypeAliasDeclaration(n)) add(n.name, "interface", n);

      if (ts.isImportDeclaration(n) && ts.isStringLiteral(n.moduleSpecifier)) {
        const c = n.importClause;
        const tags = [
          c?.isTypeOnly ? "type-only" : "",
          c?.namedBindings && ts.isNamespaceImport(c.namedBindings) ? "namespace" : "",
          !c ? "side-effect" : "",
          c?.name && c.namedBindings ? "default+named" : "",
          line(n.getStart(sf)) !== line(n.end) ? "multi-line" : "",
        ].filter(Boolean);
        imports.push({ source: n.moduleSpecifier.text, line: line(n.getStart(sf)), tags });
      } else if (ts.isExportDeclaration(n) && n.moduleSpecifier && ts.isStringLiteral(n.moduleSpecifier)) {
        imports.push({ source: n.moduleSpecifier.text, line: line(n.getStart(sf)), tags: ["re-export"] });
      } else if (ts.isImportEqualsDeclaration(n) && ts.isExternalModuleReference(n.moduleReference) && ts.isStringLiteral(n.moduleReference.expression)) {
        imports.push({ source: n.moduleReference.expression.text, line: line(n.getStart(sf)), tags: ["import-equals"] });
      } else if (ts.isCallExpression(n) && n.arguments.length === 1 && ts.isStringLiteralLike(n.arguments[0])) {
        const isRequire = ts.isIdentifier(n.expression) && n.expression.text === "require";
        const isDynamic = n.expression.kind === ts.SyntaxKind.ImportKeyword;
        if (isRequire || isDynamic)
          imports.push({ source: (n.arguments[0] as ts.StringLiteral).text, line: line(n.getStart(sf)), tags: [isRequire ? "require" : "dynamic-import"] });
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);

    const internal = new Set<string>();
    for (const imp of imports) {
      const r = ts.resolveModuleName(imp.source, abs, options, host).resolvedModule;
      if (!r || r.isExternalLibraryImport) continue;
      const target = path.relative(root, r.resolvedFileName).split(path.sep).join("/");
      if (fileSet.has(target) && target !== rel) internal.add(target);
    }
    out[rel] = { symbols, imports, internal: [...internal] };
  }
  return out;
}

// ---------------- helpers -----------------
function runTruth(cmd: string, args: string[], root: string, files: string[]): Truth {
  const out: Truth = {};
  for (let i = 0; i < files.length; i += 200) {
    const json = execFileSync(cmd, [...args, root, ...files.slice(i, i + 200)], { maxBuffer: 1 << 28, cwd: SCRIPTS }).toString();
    Object.assign(out, JSON.parse(json));
  }
  return out;
}

function compareSymbols(cc: ParsedFile[], truth: Truth) {
  let tp = 0, fp = 0, fn = 0, endExact = 0;
  const fpSamples: string[] = [], fnSamples: string[] = [];
  for (const f of cc) {
    const t = truth[f.filePath];
    if (!t || t.error) continue;
    const tkeys = new Map(t.symbols.map((s) => [`${s.name}@${s.line}`, s]));
    const ckeys = new Map(f.symbols.map((s) => [`${s.name}@${s.startLine}`, s]));
    for (const [k, s] of ckeys) {
      const ts_ = tkeys.get(k);
      if (ts_) { tp++; if (ts_.endLine === undefined || ts_.endLine === s.endLine) endExact++; }
      else { fp++; if (fpSamples.length < 15) fpSamples.push(`${f.filePath}:${s.startLine} ${s.type} ${s.name} :: ${(s.signature || "").slice(0, 90)}`); }
    }
    for (const [k, s] of tkeys) if (!ckeys.has(k)) { fn++; if (fnSamples.length < 15) fnSamples.push(`${f.filePath}:${s.line} ${s.kind} ${s.name}`); }
  }
  return { ...pr(tp, fp, fn), endLineExactAmongMatched: tp ? +(endExact / tp).toFixed(3) : null, fpSamples, fnSamples };
}

function compareImports(cc: ParsedFile[], truth: Truth) {
  let tp = 0, fp = 0, fn = 0;
  const missedByTag: Record<string, number> = {}, totalByTag: Record<string, number> = {};
  const fpSamples: string[] = [];
  for (const f of cc) {
    const t = truth[f.filePath];
    if (!t || t.error) continue;
    const tset = new Set(t.imports.map((i) => i.source));
    const cset = new Set(f.imports.map((i) => i.source));
    for (const s of cset) tset.has(s) ? tp++ : (fp++, fpSamples.length < 10 && fpSamples.push(`${f.filePath} -> ${s}`));
    for (const s of tset) if (!cset.has(s)) fn++;
    for (const i of t.imports) for (const tag of i.tags?.length ? i.tags : ["plain"]) {
      totalByTag[tag] = (totalByTag[tag] || 0) + 1;
      if (!cset.has(i.source)) missedByTag[tag] = (missedByTag[tag] || 0) + 1;
    }
  }
  return { ...pr(tp, fp, fn), totalByTag, missedByTag, fpSamples };
}

function compareInternalEdges(cc: ParsedFile[], truth: Truth, lang: string) {
  const resolver = new ImportResolver(cc.map((f) => f.filePath));
  let tp = 0, fp = 0, fn = 0;
  const fnSamples: string[] = [];
  for (const f of cc) {
    const t = truth[f.filePath];
    if (!t || t.error) continue;
    const ccTargets = new Set(
      f.imports.map((i) => resolver.resolve(i.source, f.filePath)).filter((x): x is string => !!x)
        .map((x) => (lang === "go" ? path.posix.dirname(x) : x))
    );
    const tTargets = new Set(t.internal);
    for (const x of ccTargets) tTargets.has(x) ? tp++ : fp++;
    for (const x of tTargets) if (!ccTargets.has(x)) { fn++; if (fnSamples.length < 10) fnSamples.push(`${f.filePath} -> ${x}`); }
  }
  return { ...pr(tp, fp, fn), fnSamples };
}

function chunkCoverage(cc: ParsedFile[]) {
  const chunks = chunkCode(cc, "000000000000000000000000");
  let fileLines = 0, coveredLines = 0, fileChars = 0, chunkChars = 0, maxChunkChars = 0;
  const byFile = new Map<string, Set<number>>();
  for (const c of chunks) {
    const s = byFile.get(c.filePath) || new Set<number>();
    for (let l = c.startLine; l <= c.endLine; l++) s.add(l);
    byFile.set(c.filePath, s);
    chunkChars += c.content.length;
    maxChunkChars = Math.max(maxChunkChars, c.content.length);
  }
  for (const f of cc) {
    const lines = f.content.split("\n");
    const nonBlank = lines.map((l, i) => (l.trim() ? i + 1 : 0)).filter(Boolean);
    fileLines += nonBlank.length;
    fileChars += f.content.length;
    const cov = byFile.get(f.filePath) || new Set();
    coveredLines += nonBlank.filter((l) => cov.has(l)).length;
  }
  return {
    chunks: chunks.length,
    nonBlankLineCoverage: +(coveredLines / fileLines).toFixed(3),
    duplicationFactor: +(chunkChars / fileChars).toFixed(2),
    maxChunkChars,
  };
}

function callStats(cc: ParsedFile[]) {
  const calls = extractFunctionCalls(cc);
  const defined = new Map<string, number>();
  for (const f of cc) for (const s of f.symbols) if (s.type === "function" || s.type === "method") defined.set(s.name, (defined.get(s.name) || 0) + 1);
  let candidates = 0, ambiguous = 0;
  for (const c of calls) {
    const n = defined.get(c.calleeFunction) || 0;
    if (n > 0) candidates++;
    if (n > 1) ambiguous++;
  }
  return { rawCallSites: calls.length, matchingSomeDefinedName: candidates, ambiguousName: ambiguous };
}

// ---------------- main -----------------
async function main() {
  for (const root of process.argv.slice(2).map((p) => path.resolve(p))) {
    const name = path.basename(root);
    const { files } = await detectLanguagesInRepo(root);
    const t0 = performance.now();
    const parsed = await parseFiles(files);
    const parseMs = performance.now() - t0;
    const report: Record<string, unknown> = {
      fixture: name,
      commit: execFileSync("git", ["-C", root, "rev-parse", "HEAD"]).toString().trim(),
      detectedFiles: files.length,
      byLanguage: Object.fromEntries([...new Set(files.map((f) => f.language))].map((l) => [l, files.filter((f) => f.language === l).length])),
      ccParseMs: Math.round(parseMs),
      filesWithZeroSymbols: parsed.filter((f) => f.symbols.length === 0).length,
      chunking: chunkCoverage(parsed),
      calls: callStats(parsed),
      languages: {} as Record<string, unknown>,
    };
    const groups: Record<string, ParsedFile[]> = {
      jsts: parsed.filter((f) => f.language === "javascript" || f.language === "typescript"),
      python: parsed.filter((f) => f.language === "python"),
      go: parsed.filter((f) => f.language === "go"),
    };
    for (const [lang, group] of Object.entries(groups)) {
      if (!group.length) continue;
      const rels = group.map((f) => f.filePath);
      const truth =
        lang === "jsts" ? tsTruth(root, rels)
        : lang === "python" ? runTruth("python3", ["-I", path.join(SCRIPTS, "truth_python.py")], root, rels)
        : runTruth("go", ["run", path.join(SCRIPTS, "truth_go.go")], root, rels);
      (report.languages as Record<string, unknown>)[lang] = {
        files: group.length,
        truthParseErrors: Object.values(truth).filter((t) => t.error).length,
        symbols: compareSymbols(group, truth),
        importSpecifiers: compareImports(group, truth),
        internalModuleEdges: compareInternalEdges(group, truth, lang),
      };
    }
    fs.writeFileSync(path.join(RAW, `parser-accuracy-${name}.json`), JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ fixture: name, ...Object.fromEntries(Object.entries(report.languages as object).map(([l, v]) => [l, {
      sym: [(v as any).symbols.precision, (v as any).symbols.recall],
      imp: [(v as any).importSpecifiers.precision, (v as any).importSpecifiers.recall],
      edges: [(v as any).internalModuleEdges.precision, (v as any).internalModuleEdges.recall, (v as any).internalModuleEdges.tp + (v as any).internalModuleEdges.fn],
    }])), chunking: report.chunking }));
  }
}

if (require.main === module) main().catch((e) => { console.error(e); process.exit(1); });
