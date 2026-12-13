# 08 — Analysis Engine Improvement Plan

> The engine is the product. This plan replaces the regex pipeline (01 §4.2–4.3) with a layered,
> plugin-based engine whose accuracy is measured continuously ([13](13-testing-strategy.md)).

## 1. Analysis techniques evaluated

| Technique | Accuracy for module/dependency facts | Speed | Setup needed in the user's repo | Multi-language | Verdict |
|---|---|---|---|---|---|
| Regular expressions (current) | Low. Measured import-edge recall 0–92% (01 §4.2) | Fast | None | Cheap per language, wrong per language | **Retire** |
| tree-sitter CST + queries | High for syntax (imports, declarations); no semantics | Fast, incremental | None (WASM grammars) | Excellent (hundreds of grammars) | **Use for Python** (and future languages) |
| oxc (Rust JS/TS parser, napi) | Exact JS/TS syntax incl. `import type`, re-exports; returns a module record without walking the AST | Very fast; nest (2,307 files) parsed **and resolved** in 1.25 s single-threaded **[Measured]** | None (prebuilt binaries) | JS/TS only | **Use for JS/TS** |
| oxc-resolver | Node ESM/CJS, `exports`/`imports`, tsconfig `paths` + `references`, `extensionAlias` | Fast | None | JS/TS only | **Use**. Spike agreement with tsc: **P = R = 1.000 on 7,204 edges** **[Measured]** |
| TypeScript compiler API | Exact semantics, type-aware | Slow, memory-hungry on big repos (top dependency-cruiser complaint, 03 §2) | Needs a valid tsconfig | TS/JS only | **Ground truth in tests only** |
| Language Server Protocol | Precise references and definitions | Slow startup, stateful, needs project setup per language | Toolchains installed | Broad but uneven | Not for CI. Maybe in an editor integration later |
| SCIP indexers | Precise cross-file symbols | Requires a working build | Build env | Several languages | **Ground truth in the accuracy harness** (13) |
| `go list -json` | Exact Go package graph | Fast | Go toolchain | Go | **v2 Go plugin** |
| Semantic or type analysis | Needed for precise call graphs (method dispatch, DI) | Expensive | Build env | Per language | Out of scope for v1 |
| Control-flow and data-flow | Taint, reachability inside functions | Expensive | — | — | **Not needed** for structural diff; that is SAST territory (Semgrep/CodeQL) |
| Static call graphs | Useful for "what calls X" | Name-based is cheap and noisy (current G-5/G-6); precise needs types | — | — | v2+, labelled `inferred` |
| Intermediate representation | Normalises across languages | — | — | Yes | **Yes**, small and fact-based (§3) |
| Hybrid (syntax + resolver + optional precise backends) | Best accuracy per cost | — | — | — | **Chosen architecture** |

## 2. What can be known statically, and how sure we are

| Fact | JS/TS | Python | Confidence label |
|---|---|---|---|
| Module A imports module B (static specifier) | Exact (oxc + resolver) | Exact for absolute and relative imports within detected roots | `resolved` |
| Type-only dependency | Exact (`import type`, `export type`) | `if TYPE_CHECKING:` blocks (syntactic) | `resolved` + `typeOnly` |
| Conditional or optional import | `try { require() }` (syntactic) | `try/except ImportError`, `if sys.version_info` | `resolved` + `conditional` |
| Dynamic import with a literal | `import("./x")`, `require("./x")` | `importlib.import_module("pkg.x")` with a literal | `resolved` + `dynamic` |
| Dynamic import with a computed specifier | `import(\`./locale/${l}\`)` | `importlib.import_module(name)` | `unresolved` (reported, with a glob guess where possible) |
| Re-export (barrel) attribution | Exact name tracing through `export {x} from`, `export * from` | `from .x import y` inside `__init__.py`, plus `__all__` | `resolved` (`via` barrel) |
| Function A calls function B | Name plus import binding (no types) | Same | `inferred` (never gates CI in v1) |
| DI-wired dependencies (Nest providers, FastAPI `Depends`) | Constructor parameter types reference imports, so the module edge exists but call targets are not resolvable | `Depends(func)` references are syntactic | Module edge `resolved`; call edge `inferred` |
| Monkey-patching, `__getattr__`, `sys.modules` tricks, `globalThis` registries | Not knowable | Not knowable | Documented blind spot |

**False positives** (in the new engine) come from:
- **Path ambiguity.** A Python namespace package and a sibling module can share a name. The resolver reports
  both candidates as `ambiguous` and does not pick one.
- **Platform-conditional files** (`*.native.ts`, `*.web.ts`). Resolved per configured conditions.

**False negatives** come from:
- computed specifiers;
- runtime plugin loading;
- generated code not in git (Prisma, protobuf, GraphQL codegen). These are reported as `unresolved: missing
  target`, and an optional `generated` glob lets users declare them.

## 3. Intermediate representation (IR)

Designed from the requirements of `diff`, `check`, `impact` and the viewer, **not** from a generic
ontology. Anything those features do not consume is left out.

```mermaid
classDiagram
  class Module {
    id: string  (repo-relative path)
    lang: "ts"|"js"|"py"|"go"
    package?: PackageId
    isTest: boolean
    isEntry: boolean
    loc: number
    parseStatus: ok|error
  }
  class Package {
    id: string  (manifest name or dir)
    root: string
    manifest: "package.json"|"pyproject.toml"|"setup.cfg"|"go.mod"
  }
  class External {
    id: string  (npm/PyPI name, normalised)
    declared: boolean
  }
  class Folder {
    id: string  (path prefix, derived)
  }
  class ImportEdge {
    from: ModuleId
    to: ModuleId|ExternalId|null
    specifier: string
    kind: static|type|dynamic|require|side-effect|reexport
    confidence: resolved|ambiguous|unresolved
    via?: ModuleId[]  (barrels traversed)
    conditional: boolean
    evidence: Span
  }
  class SymbolRef {
    from: ModuleId
    name: string
    to: ModuleId
    confidence: inferred
  }
  Module "1" --> "*" ImportEdge
  Package "1" --> "*" Module
  Folder "1" --> "*" Module
  ImportEdge --> External
```

- **Not in v1:** `Calls`, `Reads/Writes` (database), `Deploys/Configures` (infrastructure, owned by the
  sibling product), `Service`, `API endpoint`. Endpoints and entry points are modelled as *attributes*
  (`isEntry`, plus a later `entries[]` with framework detection) rather than new node kinds, until a feature
  needs them.
- **Derived views, computed and never stored:** folder graph (condensation by path prefix at depth *k*),
  package graph, SCCs, and fan-in/fan-out.
- **Serialisation:** the IR is the `--format json` output (with `schemaVersion`). Every interface (Action,
  viewer, MCP) consumes the same JSON.

### Edge evidence

```ts
interface Span { file: string; line: number; column: number; text: string } // text = the import statement, trimmed to 200 chars
```

Every reported finding links to the span. The PR comment renders it as a permalink.

## 4. Resolution

Resolution is **per snapshot** and is never cached across snapshots. Whether `./foo` resolves to `foo.ts`,
`foo/index.ts` or `foo.js` depends on which files exist and on configuration files, not on the importer's
content. Parsing is cached by blob OID (§6); resolution re-runs. The spike shows it is cheap: nest's 6,865
edges resolved inside 1.25 s, parse included **[Measured]**.

### 4.1 JS/TS (`lang-js`)

| Concern | Approach |
|---|---|
| Specifier → file | `oxc-resolver` `ResolverFactory` with `extensionAlias {".js": [".ts",".tsx",".js"]}`, TS-first `extensions`, `conditionNames ["import","require","node","default"]`, and `tsconfig: {configFile, references: "auto"}` (options verified in oxc-resolver docs) |
| Nearest tsconfig per file | `findTsconfigSync`, then one resolver per distinct tsconfig (`cloneWithOptions`) |
| Workspaces | Package `name` → directory map from root `package.json` `workspaces` / `pnpm-workspace.yaml`. An import of a workspace package resolves **into the repo**, never into `node_modules` |
| `node_modules` | Never read. Bare specifiers that are not workspace packages become `External(name)`, normalised to the package name (`@scope/pkg/sub` → `@scope/pkg`) |
| Reading files at a git ref | oxc-resolver's Node binding reads the real filesystem. A custom FS is only available from Rust (`ResolverGeneric::new_with_file_system`). **v1:** a working tree is resolved directly. The merge-base snapshot is materialised with `git worktree add --detach` into `.code-compass/base/`, reused and updated incrementally. **Later:** wrap the Rust crate behind a napi FS callback, if materialisation proves to be a bottleneck (11) |
| Barrels | §4.3 |

### 4.2 Python (`lang-python`)

There is no off-the-shelf resolver that works without an installed environment, so this one is written
in-house:

1. **Find import roots.** Candidates are the repo root, plus `src/`, `lib/` and `python/` when they contain
   packages. Also any directory named in `pyproject.toml`: `[tool.setuptools.packages.find] where`,
   `[tool.hatch.build.targets.wheel] packages`, poetry `packages`, and `setup.cfg` `package_dir`. Plus test
   roots implied by `pytest.ini`/`pyproject` `pythonpath`.
2. **Build a module index.** Map the dotted name to the file, for `pkg/__init__.py` and `pkg/mod.py`.
   PEP 420 namespace packages (directories without `__init__.py`) are allowed only under a detected root.
3. **Relative imports.** Resolve `from ..a import b` against the importer's package, using its level.
   Overshooting the package root gives `unresolved` with reason `beyond-top-level`.
4. **`from pkg import name`.** `name` may be a submodule (`pkg/name.py`) or an attribute defined in
   `pkg/__init__.py`. Prefer the submodule if the file exists, otherwise the edge goes to `__init__.py`,
   with barrel tracing (§4.3).
5. **Multiple roots claiming a name.** Mark the edge `ambiguous` with all candidates. Never guess.
6. **Attributes.** `TYPE_CHECKING` blocks mark edges `typeOnly`. `try/except ImportError` marks them
   `conditional`. `importlib.import_module("<literal>")` and `__import__("<literal>")` are `dynamic`.
7. **External packages.** Normalise names with PEP 503. Compare against declared dependencies (pyproject,
   requirements, setup.cfg). The stdlib list comes from `sys.stdlib_module_names`, captured per supported
   Python version at build time.

Ground truth for Python accuracy is `truth_python.py` today, plus a reference run of a mature
dependency-analysis tool on the fixtures (13).

### 4.3 Barrel (re-export) tracing: mandatory in v1

Without it, every module "depends on" `index.ts` or `__init__.py`. Layering and impact results then become
meaningless for any repo that uses barrels.

```mermaid
flowchart LR
  A["feature/a.ts<br/>import { useAuth } from '@/lib'"] -->|"specifier edge"| B["lib/index.ts<br/>export * from './auth'<br/>export { db } from './db'"]
  B -->|"re-export"| C["lib/auth.ts<br/>export function useAuth"]
  A -. "attributed edge (via lib/index.ts)" .-> C
```

- **Inputs** are the imported names and each barrel's export table: named re-exports, `export *`, and
  `__all__` / `from .x import y`.
- **Output:** an attributed edge `A → C` with `via: [lib/index.ts]`. The raw `A → lib/index.ts` edge is
  kept, flagged `barrel`, so both views are available.
- **`import * as ns` and side-effect imports** cannot be attributed by name, so they stay on the barrel
  (`confidence: resolved`, with the note `namespace`).
- **Cycles** in re-export chains are detected and cut. Depth is capped at 16.

## 5. Confidence model

| Label | Meaning | Gates CI by default? | Rendered as |
|---|---|---|---|
| `resolved` | Static specifier resolved to exactly one in-repo file or a declared external | Yes | Solid edge |
| `ambiguous` | Several candidates (Python namespace collisions, multiple roots) | No; reported | Dashed, amber |
| `unresolved` | Could not resolve: missing file, computed specifier, unknown alias | No; **listed in its own section** | Not drawn, listed with reason |
| `inferred` | Symbol-level relation from names plus bindings (no types) | Never in v1 | Dotted, grey; opt-in |

A **per-run resolution summary** is always printed (`resolved 6,865 · ambiguous 0 · unresolved 12`). A
sudden rise in unresolved imports is itself a finding in `diff`, because it usually means a config change
broke resolution.

## 6. Incremental and cached design

| Layer | Key | Invalidation |
|---|---|---|
| Parse facts | `(blobOid, pluginId, pluginVersion)` | Content-addressed. Never stale; LRU-pruned by size |
| Config facts (tsconfig, package manifests, pyproject) | Blob OID of each config file | Same |
| Resolution | — | Recomputed per run (§4) |
| Analyses | — | Recomputed per run (milliseconds) |

The working tree has no OIDs for modified files, so a content hash (`git hash-object --stdin` equivalent,
computed in-process) keeps the same keyspace.

## 7. Plugin (analyzer) API for contributors

```ts
export interface LanguagePlugin {
  id: string;                       // "js", "python"
  version: string;                  // bump to invalidate cached facts
  matches(path: string): boolean;   // by extension/shebang
  configFiles: string[];            // globs whose OIDs the resolver depends on
  extract(input: { path: string; source: string }): FileFacts;              // pure, worker-safe
  createResolver(ctx: SnapshotContext): (facts: FileFacts) => ImportEdge[]; // per snapshot
  testFile?(path: string, facts: FileFacts): boolean;                       // for affected tests
}

export interface FileFacts {
  imports: Array<{ specifier: string; kind: ImportEdge["kind"]; names: string[] | "*" | null;
                   typeOnly: boolean; conditional: boolean; span: Span }>;
  reexports: Array<{ specifier: string | null; names: string[] | "*"; span: Span }>;
  exports: string[];
  declarations: Array<{ name: string; kind: "function"|"class"|"variable"|"type"; span: Span }>;
  parseErrors: Array<{ message: string; span: Span }>;
}
```

- **Plugins never touch the filesystem directly.** They receive a `SnapshotContext` with `readFile`,
  `exists` and `list`, backed by git or the working tree. That makes them testable with in-memory
  fixtures.
- **Contribution checklist:** extractor, resolver, at least 3 pinned fixtures with ground truth, and
  accuracy over the release threshold (§8).
- **Framework detectors** (entry points such as Next.js `app/` routes, FastAPI routers, Django apps) are a
  second, smaller plugin type (`EntryDetector`) that only sets `isEntry`. They are a good first
  contribution.

## 8. Accuracy targets (release gates)

| Metric (vs. ground truth, per fixture) | v0.1 gate | v1.0 gate | Today |
|---|---|---|---|
| JS/TS internal edge precision / recall | ≥ 0.99 / ≥ 0.98 | ≥ 0.995 / ≥ 0.99 | 0–1.0 / 0.008–0.92 (current) · 1.0 / 1.0 (spike) |
| Python internal edge precision / recall | ≥ 0.97 / ≥ 0.95 | ≥ 0.99 / ≥ 0.98 | 0 / 0 (current) |
| Barrel attribution correctness (synthetic suite) | 100% of cases | 100% | n/a |
| Unresolved rate on fixtures (excluding computed specifiers) | ≤ 1% | ≤ 0.5% | — |
| Output determinism (byte-identical reruns) | 100% | 100% | — |

The method, fixture list and CI wiring are in [13](13-testing-strategy.md). The numbers are published in
the README on every release (14).
