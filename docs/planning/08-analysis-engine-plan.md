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
