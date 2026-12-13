# 07 — Proposed Target Architecture

> This architecture serves the direction in [06](06-product-direction.md): a local-first, deterministic
> structural-analysis engine whose main use is `code-compass diff`. Engine internals (IR, resolvers,
> confidence model) are in [08](08-analysis-engine-plan.md); performance budgets are in [11](11-performance-scalability-plan.md).

## 1. Goals and non-goals

**Goals:**
- **G1.** `npx code-compass diff` on a 5k-file repo in **under 10 s warm and 60 s cold** (budgets in 11).
- **G2.** Edge accuracy of **≥ 0.98 precision and recall** against compiler ground truth on the fixture corpus
  (13), reported on every release.
- **G3.** Zero required configuration, with an optional data-only config file.
- **G4.** Runs without network access, without databases and without executing repository code.
- **G5.** The same core powers the CLI, the GitHub Action, the HTML report, `serve` and MCP.

**Non-goals (v1):**
- Hosted service or accounts.
- LLM features.
- Languages beyond JS/TS and Python (Go comes in v2 through `go list`).
- Call-graph precision guarantees (symbol-level edges are labelled `inferred`).
- Config, env, secrets and infrastructure mapping (sibling product).

## 2. Component view

```mermaid
flowchart TB
  subgraph Interfaces
    CLI[cli<br/>diff · check · impact · graph · report · doctor]
    ACT[GitHub Action<br/>PR comment + check run]
    SRV[serve<br/>127.0.0.1 viewer]
    MCP[mcp<br/>stdio, read-only]
    LSP[server<br/>LSP, GraphSession]
    VSC[VS Code extension<br/>diagnostics · tree · hover]
  end
  VSC --> LSP
  subgraph Core["@code-compass/core"]
    SRC[Snapshot source<br/>git ls-tree / cat-file --batch<br/>or working tree]
    EXT[Extractor runner<br/>per-file facts, worker pool]
    CACHE[(Fact cache<br/>.code-compass/cache.sqlite<br/>key = blob OID + extractor version)]
    RES[Resolver runner<br/>per snapshot, never cached]
    G[Graph model<br/>in-memory adjacency, IR]
    AN[Analyses<br/>delta · cycles · layering · fan-in · affected tests · hotspots]
    RUL[Rules + baseline<br/>inferred or from compass.json]
    REP[Reporters<br/>terminal · json · markdown · sarif · html]
  end
  subgraph Plugins["Language plugins"]
    JS["@code-compass/lang-js<br/>oxc-parser + oxc-resolver"]
    PY["@code-compass/lang-python<br/>tree-sitter (WASM) + package resolver"]
    GO["@code-compass/lang-go (v2)<br/>go list -json"]
  end
  CLI & ACT & SRV & MCP & LSP --> SRC
  SRC --> EXT --> CACHE
  EXT --> JS & PY & GO
  CACHE --> RES
  RES --> JS & PY & GO
  RES --> G --> AN --> RUL --> REP
  REP --> CLI & ACT & SRV & MCP & LSP
```

| Component | Responsibility | Key design decision |
|---|---|---|
| Snapshot source | Enumerate files and read contents at a ref **without checkout** | `git ls-tree -r -z <ref>` plus one long-lived `git cat-file --batch` process. The working tree is a special snapshot (uncommitted changes) |
| Extractor | Pure function `(path, bytes) → FileFacts`: declarations, import specifiers with kind and spans, re-exports, top-level symbols, test markers | **Pure and per-file**, so it is cacheable by blob OID. Runs in a `worker_threads` pool |
| Fact cache | Avoid re-parsing unchanged blobs across runs and refs | SQLite through `node:sqlite` (Stable in current Node docs; see 17 D-3). Key `(oid, plugin, pluginVersion)`. Safe to delete |
| Resolver | `(snapshot, FileFacts[]) → edges` using tsconfig, package manifests, Python roots | **Re-run on every snapshot** (cheap), because resolution depends on files outside the importer (see 08 §4) |
| Graph model | Nodes (modules, packages, folders, external packages) and typed edges with confidence | Held in memory: 50k nodes and 500k edges fit in about 100 MB **[Hypothesis — benchmark in 11]** |
| Analyses | Pure functions over one or two graphs | Tarjan SCC for cycles, BFS for reach, folder condensation for layering |
| Rules and baseline | Inferred layering at the merge-base; optional `compass.json` rules; a baseline file of accepted violations | Data-only config. Rules are JSON, not JS |
| Reporters | Render findings | Every finding carries `evidence: {file, line, text, resolution}` |
| `GraphSession` (added 2026-12-13) | Long-lived state for editors: the base graph cached per merge-base commit, and a head graph updated from changed files | On save: re-extract the changed files, re-resolve their imports and the importers of paths that appeared or disappeared, then re-run the analyses. Must equal a cold rebuild (property test, CC-120) |
| Language server | Exposes a `GraphSession` over LSP: diagnostics on import lines, custom requests for the diff, importers and `explain` | Editor-neutral (VS Code first; Neovim, Zed and JetBrains can reuse it). Runs in its own process, so the editor never blocks on parsing |
| Snapshot worktrees (as built) | Commits are checked out into detached worktrees in the **user cache directory**, never under the repository, with hooks and LFS smudging disabled | Resolution walks up parent directories for `tsconfig.json` and `package.json`; a snapshot inside the repo would pick up the working tree's config (CC-100) |

## 3. The `diff` flow

```mermaid
sequenceDiagram
  autonumber
  participant U as Developer / Action
  participant C as cli diff
  participant S as Snapshot source
  participant X as Extractor (+cache)
  participant R as Resolver
  participant A as Analyses
  U->>C: code-compass diff [--base origin/main] [--head HEAD]
  C->>S: merge-base(base, head) → M
  S-->>C: tree(M), tree(head) as (path, oid) lists
  C->>X: facts for union of OIDs (cache hits for unchanged blobs)
  X-->>C: FileFacts by OID
  C->>R: resolve snapshot M, resolve snapshot head
  R-->>C: graph(M), graph(head)
  C->>A: delta(M, head) · cycles(head) − cycles(M) · inferred layers(M) vs head edges · fan-in of touched modules · affected tests
  A-->>C: findings (+ unresolved imports as their own category)
  C-->>U: terminal / markdown / json, exit code 0 · 1 (new violations) · 2 (tool error)
```

- **Cold run:** every blob is parsed once and both snapshots share most OIDs.
- **Warm run:** only blobs changed since the last run are parsed (the cache is keyed by content).
- **Shallow clones** (the default for `actions/checkout`) lack the merge-base. The Action documents
  `fetch-depth: 0`, and the CLI fails with an actionable message rather than diffing against the wrong
  commit.

## 4. Package layout (target repository)

```
code-compass/
├── packages/
│   ├── core/            # snapshot source, cache, graph, analyses, rules, reporters (no language knowledge)
│   ├── lang-js/         # oxc-parser extractor + oxc-resolver resolver, barrel tracing
│   ├── lang-python/     # tree-sitter extractor + package-root resolver
│   ├── cli/             # `code-compass` bin; argument parsing; exit codes
│   ├── action/          # GitHub Action wrapper (comment upsert, check run, artifact upload)
│   ├── server/          # language server: GraphSession over LSP (editor-neutral)
│   ├── vscode/          # VS Code extension: thin LSP client, tree view, status bar, webview host
│   └── viewer/          # one UI bundle for `serve`, `report --html` and the VS Code webview (19)
├── fixtures/            # pinned real repos (by URL+SHA) and synthetic edge-case repos (13)
├── bench/               # benchmark suite (11)
└── docs/                # user docs + planning/
```

- **npm workspaces** (already used today) and TypeScript project references.
- **Node ≥ 22 LTS** is the engine floor, for `node:sqlite` and stable `worker_threads`. Confirm the minimum
  version that ships `node:sqlite` without a flag before setting `engines` (17 D-3).
- **Dependencies are kept small:** `oxc-parser`, `oxc-resolver`, `web-tree-sitter` plus grammar WASM, a CLI
  argument parser, and `picomatch`. All ship prebuilt or WASM binaries, so **no node-gyp**. The current
  `tree-sitter@0.21` native build already fails on Node 26 (01 §1.1).

## 5. Interfaces

| Interface | Shape | Notes |
|---|---|---|
| CLI | `code-compass <cmd>`; `--format terminal|json|md|sarif|html`; stable exit codes | The JSON schema is versioned (`schemaVersion`) and is the contract for all other interfaces |
| GitHub Action | `uses: code-compass/action@v0` with `base`, `fail-on`, `comment: auto|always|never` | Upserts **one** comment (hidden marker), collapses it when the PR is clean, uploads the HTML report as an artifact |
| HTML report | Single self-contained file | Offline; for CI artifacts and sharing (19) |
| `serve` | `127.0.0.1:<random>`, token in the URL | Read-only viewer over the same JSON |
| MCP (P3) | stdio; tools: `dependents`, `dependencies`, `path_between`, `diff_summary`, `cycles` | Read-only; repo-root jail |
| Library | `@code-compass/core` API | For integrators; semver after 1.0 |

## 6. Why no database server or graph database

| Need | Size at the high end | Choice |
|---|---|---|
| Module graph traversal (reach, SCC, paths) | ~50k nodes, ~500k edges | In-memory adjacency arrays; Tarjan/BFS are O(V+E), milliseconds |
| Persist parse results between runs | ~50k blobs × a few KB of facts | SQLite file (or JSONL fallback) |
| Search | File and module names | In-memory fuzzy match in the viewer |
| Vector search | Not needed (no LLM) | — |

Neo4j, MongoDB and Redis are not needed. This removes three services, their credentials and ports
(05 SEC-10), and the entire job-queue failure class (01 I-4).

## 7. Cross-cutting concerns

- **Errors:** a file that fails to parse produces a finding (`parse-error`) and never fails the run.
  Non-retryable errors exit with code 2 and an actionable message.
- **Logging:** `--verbose` / `--debug` to stderr. Machine output only on stdout.
- **Observability:** a `--timings` flag prints the per-stage breakdown (also used by the benchmark suite).
- **Configuration:** `compass.json` (JSON Schema published), discovered upward from the working directory.
  Env vars only for CI conveniences, never required.
- **Determinism:** stable sort orders everywhere, so output is byte-identical for identical inputs
  (snapshot-tested).
- **Security:** see 05 §3. No code execution, data-only config, read-only interfaces bound to localhost.

## 8. Migration from the current repository

```mermaid
flowchart LR
  A["main @ 8854fed<br/>RAG web app"] -->|"tag v0-rag<br/>(no users, so no patch)"| B[v0-rag tag]
  B --> C["main: remove server/, client/,<br/>docker-compose.yml; keep docs/, brand assets"]
  C --> D["packages/core + lang-js<br/>+ fixtures + accuracy CI"]
  D --> E["lang-python + diff/check<br/>+ Action → v0.1.0"]
  E --> F["viewer (serve/report),<br/>impact, hotspots, mcp"]
```

- Keep the repository name, history and issue tracker. The README explains the pivot and links the
  `v0-rag` tag for anyone who used the web app.
- `client/` theme tokens and `CompassMark.tsx` move to `packages/viewer` (19).
