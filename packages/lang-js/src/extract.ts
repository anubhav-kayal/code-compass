import { parseSync, Visitor } from "oxc-parser";
import type { FileFacts, ImportFact, ReexportFact, Span } from "@code-compass/core";

type Located<T> = T & { offset: number };

function lineStarts(src: string): number[] {
  const starts = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

/** 1-based line and column of a UTF-16 offset (oxc's JS API reports UTF-16 offsets). */
function position(starts: number[], offset: number): { line: number; column: number } {
  let lo = 0;
  let hi = starts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, column: offset - starts[lo]! + 1 };
}

const collapse = (text: string) => text.replace(/\s+/g, " ").trim().slice(0, 200);
const literal = (raw: string) => /^(['"])(.*)\1$/s.exec(raw)?.[2] ?? /^`([^`$]*)`$/.exec(raw)?.[1] ?? null;

/** Extract the module requests and exports of one JS/TS file. Pure: no filesystem access. */
export function extractJs(file: string, source: string): FileFacts {
  const result = parseSync(file, source);
  const starts = lineStarts(source);
  const spanOf = (start: number, end: number): Span => ({ ...position(starts, start), text: collapse(source.slice(start, Math.min(end, start + 400))) });
  const lineSpan = (offset: number): Span => {
    const { line, column } = position(starts, offset);
    return { line, column, text: collapse(source.slice(starts[line - 1], starts[line] ?? source.length)) };
  };

  const imports: Array<Located<ImportFact>> = [];
  const reexports: Array<Located<ReexportFact>> = [];
  const exports: string[] = [];

  for (const s of result.module.staticImports) {
    const entries = s.entries;
    const nameOf = (e: (typeof entries)[number]) => (e.importName.kind === "Default" ? "default" : e.importName.name ?? "default");
    const names = entries.some((e) => e.importName.kind === "NamespaceObject") ? "*" : entries.map(nameOf);
    const typeOnly = entries.length > 0 && entries.every((e) => e.isType);
    const typeNames = typeOnly ? [] : entries.filter((e) => e.isType).map(nameOf);
    imports.push({
      specifier: s.moduleRequest.value,
      kind: entries.length ? "static" : "side-effect",
      names,
      typeOnly,
      ...(typeNames.length ? { typeNames } : {}),
      span: spanOf(s.start, s.end),
      offset: s.start,
    });
  }

  for (const s of result.module.staticExports) {
    const fromStatement = source.startsWith("export", s.start); // `import q …; export { q }` is reported on the import
    const grouped = new Map<string, Located<ReexportFact>>();
    for (const e of s.entries) {
      const exported = e.exportName.kind === "Default" ? "default" : e.exportName.name;
      if (!e.moduleRequest) {
        if (exported) exports.push(exported);
        continue;
      }
      const spec = e.moduleRequest.value;
      const offset = fromStatement ? s.start : e.start;
      let fact = grouped.get(spec);
      if (!fact) {
        fact = { specifier: spec, names: [], typeOnly: true, span: fromStatement ? spanOf(s.start, s.end) : lineSpan(e.start), offset };
        grouped.set(spec, fact);
      }
      fact.typeOnly &&= e.isType;
      if (e.importName.kind === "AllButDefault") fact.names = "*";
      else if (fact.names !== "*") fact.names.push({ imported: e.importName.kind === "All" ? "*" : e.importName.name ?? "default", exported: exported ?? "*" });
    }
    for (const fact of grouped.values()) {
      reexports.push(fact);
      if (fromStatement) {
        const names = fact.names === "*" || fact.names.some((n) => n.imported === "*") ? "*" : fact.names.map((n) => n.imported);
        imports.push({ specifier: fact.specifier, kind: "reexport", names, typeOnly: fact.typeOnly, span: fact.span, offset: fact.offset });
      }
    }
  }

  let computedImports = 0;
  for (const d of result.module.dynamicImports) {
    const spec = literal(source.slice(d.moduleRequest.start, d.moduleRequest.end).trim());
    if (spec !== null) imports.push({ specifier: spec, kind: "dynamic", names: null, typeOnly: false, span: spanOf(d.start, d.end), offset: d.start });
    else computedImports++;
  }

  if (/\brequire\s*\(/.test(source)) {
    // Only walk the AST when the text can contain a require call (most ESM files cannot).
    new Visitor({
      TSImportEqualsDeclaration(node: any) {
        const expr = node.moduleReference?.type === "TSExternalModuleReference" ? node.moduleReference.expression : null;
        if (expr?.type === "Literal" && typeof expr.value === "string")
          imports.push({ specifier: expr.value, kind: "require", names: null, typeOnly: node.importKind === "type", span: spanOf(node.start, node.end), offset: node.start });
      },
      CallExpression(node: any) {
        const arg = node.arguments?.[0];
        if (node.callee?.type === "Identifier" && node.callee.name === "require" && node.arguments.length === 1 && arg?.type === "Literal" && typeof arg.value === "string")
          imports.push({ specifier: arg.value, kind: "require", names: null, typeOnly: false, span: spanOf(node.start, node.end), offset: node.start });
      },
    }).visit(result.program);
  }

  const strip = <T>({ offset: _offset, ...rest }: Located<T>) => rest as T;
  return {
    imports: imports.sort((a, b) => a.offset - b.offset).map(strip),
    reexports: reexports.sort((a, b) => a.offset - b.offset).map(strip),
    exports: [...new Set(exports)],
    parseErrors: result.errors.map((e) => e.message),
    ...(computedImports ? { computedImports } : {}),
  };
}
