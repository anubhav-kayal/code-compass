/**
 * Intermediate representation shared by language plugins and analyses (docs/planning/08 §3, §7).
 * Only what `check`, `diff` and the viewer consume is modelled.
 */

/** Where a fact comes from: 1-based line and column, and the statement text (whitespace collapsed, ≤ 200 chars). */
export interface Span {
  line: number;
  column: number;
  text: string;
}

export type ImportKind = "static" | "side-effect" | "dynamic" | "require" | "reexport";

/** One module request in a file. Re-exports appear here too (kind "reexport"), so every dependency is an import. */
export interface ImportFact {
  specifier: string;
  kind: ImportKind;
  /** Imported names ("default" for a default import), "*" for a namespace, null when unknown (dynamic, require). */
  names: string[] | "*" | null;
  /** True when every imported binding is type-only: the import disappears at runtime. */
  typeOnly: boolean;
  /** Names imported with an inline `type` modifier when the statement as a whole is not type-only. */
  typeNames?: string[];
  span: Span;
}

/** `export { a as b } from "./m"` → names [{imported:"a", exported:"b"}]; `export * from "./m"` → "*". */
export interface ReexportFact {
  specifier: string;
  names: Array<{ imported: string; exported: string }> | "*";
  typeOnly: boolean;
  span: Span;
}

export interface FileFacts {
  imports: ImportFact[];
  reexports: ReexportFact[];
  /** Names this file exports from its own declarations ("default" included). */
  exports: string[];
  parseErrors: string[];
  /** Dynamic imports whose argument is not a static string; only set when > 0. */
  computedImports?: number;
}

/** What an import specifier points at, in one snapshot. */
export type Resolution =
  | { kind: "internal"; path: string }
  | { kind: "external"; name: string }
  /** A file in the repository that is not analysed as code (JSON, CSS, declaration files). */
  | { kind: "asset"; path: string }
  | { kind: "unresolved"; reason: string };

export interface ResolveContext {
  /** Absolute directory of the snapshot on disk. */
  root: string;
  /** Repository-relative files of the snapshot that are analysed. */
  files: ReadonlySet<string>;
  /** Every repository file of the snapshot (not only analysed ones), sorted, POSIX, relative. */
  paths?: readonly string[];
}

/** A language plugin: a pure extractor plus a per-snapshot resolver (08 §7). */
export interface LanguagePlugin {
  id: string;
  /** Bump to invalidate cached facts. */
  version: string;
  matches(file: string): boolean;
  extract(file: string, source: string): FileFacts;
  createResolver(ctx: ResolveContext): (fromFile: string, specifier: string) => Resolution;
}
