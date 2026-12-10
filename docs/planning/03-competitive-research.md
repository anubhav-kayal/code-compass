# 03 — Competitive Research

> Researched 2026-12-10. Star counts, licenses and last-push dates were read from the GitHub REST API
> (`api.github.com/repos/<owner>/<repo>`) on that date. Every claim carries a source URL. Claims that could
> not be confirmed are marked **unverified**. Issue references come from GitHub issue searches sorted by
> reactions/comments; for most of them only the **titles** were read, so "complaint" readings are
> title-level interpretations.
>
> Legend used across the planning set: **[Verified]** = read in this repo's code · **[Measured]** = produced
> by a script in `evidence/` · **[Sourced]** = external, with URL · **[Hypothesis]** = not yet proven ·
> **[Recommendation]** = proposal.

## 1. How the landscape splits

Code Compass today combines four product ideas: (1) a code graph, (2) RAG chat over a repository,
(3) code search, and (4) graph visualisation. Each of these already has strong, specialised competitors.

```mermaid
quadrantChart
    title Positioning (qualitative, author's judgement from the evidence below)
    x-axis "LLM-generated output" --> "Deterministic output"
    y-axis "Hosted or heavy setup" --> "Local, zero-setup"
    quadrant-1 "Deterministic and local: Code Compass target"
    quadrant-2 "AI and local"
    quadrant-3 "AI and hosted"
    quadrant-4 "Deterministic and hosted"
    DeepWiki: [0.1, 0.15]
    Google Code Wiki: [0.12, 0.1]
    GitDiagram: [0.2, 0.3]
    DeepWiki-Open: [0.15, 0.45]
    Repomix: [0.85, 0.9]
    dependency-cruiser: [0.92, 0.85]
    Madge: [0.9, 0.82]
    import-linter: [0.93, 0.8]
    code-review-graph: [0.7, 0.75]
    codebase-memory-mcp: [0.72, 0.88]
    GitNexus: [0.55, 0.7]
    Sourcegraph: [0.8, 0.1]
    CodeScene: [0.85, 0.2]
    Code Compass today: [0.25, 0.2]
```

**Code Compass today** sits in the crowded hosted/AI corner, and it is the weakest entry there. It needs four
running services (MongoDB, Neo4j, Redis and an LLM), and its parser is regex-based
([01-current-state-audit.md](01-current-state-audit.md)).

## 2. Static dependency analysis

| Tool | What it does | Languages | Distribution / license | Adoption (2026-12-10) | Status |
|---|---|---|---|---|---|
| [dependency-cruiser](https://github.com/sverweij/dependency-cruiser) | Rule-based dependency validation plus graphs; has a known-violations baseline | JS, TS, CoffeeScript | npm CLI · MIT | ~7.5k★, v18.9.1 released 2026-12-08 | Very active |
| [Madge](https://github.com/pahen/madge) | Dependency graph and circular-dependency finder | JS, TS (CJS/AMD/ESM) | npm · MIT; images need Graphviz | ~10.2k★, last npm release 2024-08-05 | Maintained, slow |
| [code2flow](https://github.com/scottrogowski/code2flow) | Call graphs from AST plus name heuristics | Python, JS, Ruby, PHP | pip · MIT | ~4.6k★, last PyPI release 2023-01 | Maintenance mode |
| [pydeps](https://github.com/thebjorn/pydeps) | Python module dependency graphs | Python | pip · BSD-2 | ~2.1k★, pushed 2026-11-30 | Active |
| [import-linter](https://github.com/seddonym/import-linter) | Import contracts (layers, forbidden, independence, acyclic) plus a new drill-down browser UI ([docs](https://import-linter.readthedocs.io/en/stable/ui/)) | Python | pip · BSD-2 | ~1.3k★, pushed 2026-12-09 | Active |
| [ArchUnit](https://github.com/TNG/ArchUnit) | Architecture rules written as unit tests | JVM | Maven · Apache-2.0 | ~3.9k★, v1.5.1 2026-09-25 | Active |
| [ts-arch](https://github.com/ts-arch/ts-arch) | ArchUnit-style rules for TS, cycle checks, PlantUML conformance | TS/JS | npm · MIT | ~675★, pushed 2026-03-26 | Low activity |
| [Nx graph](https://nx.dev/docs/features/explore-graph) / [affected](https://nx.dev/docs/features/ci-features/affected) | Project- and task-level graph; selects affected tasks from git base/head | JS monorepos | npm · MIT | ~29.5k★ | Very active |
| [Turborepo](https://github.com/vercel/turborepo) | Task graph (`--graph` outputs svg/html/mermaid/dot) | JS monorepos | npm · MIT | ~31.5k★ | Very active |

### What users of these tools complain about (title-level reading)

- **TS path aliases and module resolution.** This is the most frequent failure across the JS tools: Madge
  [#463](https://github.com/pahen/madge/issues/463), [#399](https://github.com/pahen/madge/issues/399),
  [#359](https://github.com/pahen/madge/issues/359), [#317](https://github.com/pahen/madge/issues/317),
  [#406](https://github.com/pahen/madge/issues/406); dependency-cruiser
  [#398](https://github.com/sverweij/dependency-cruiser/issues/398).
- **Monorepo and workspace support.** dependency-cruiser
  [#565](https://github.com/sverweij/dependency-cruiser/issues/565) (open, #2 by reactions),
  [#919](https://github.com/sverweij/dependency-cruiser/issues/919),
  [#859](https://github.com/sverweij/dependency-cruiser/issues/859); Madge
  [#253](https://github.com/pahen/madge/issues/253), [#428](https://github.com/pahen/madge/issues/428).
- **Wrong edges from type-only imports, barrels and dynamic imports.** Madge
  [#232](https://github.com/pahen/madge/issues/232) (most reacted),
  [#322](https://github.com/pahen/madge/issues/322), [#426](https://github.com/pahen/madge/issues/426),
  [#157](https://github.com/pahen/madge/issues/157); dependency-cruiser
  [#695](https://github.com/sverweij/dependency-cruiser/issues/695),
  [#1082](https://github.com/sverweij/dependency-cruiser/issues/1082). code2flow
  [#68](https://github.com/scottrogowski/code2flow/issues/68) covers same-name collisions.
- **Unreadable large graphs.** Users ask for group-by-folder, focus-with-depth, cycles-only views and a
  dependency structure matrix (DSM): Madge [#202](https://github.com/pahen/madge/issues/202); dependency-cruiser
  [#985](https://github.com/sverweij/dependency-cruiser/issues/985),
  [#564](https://github.com/sverweij/dependency-cruiser/issues/564),
  [#66](https://github.com/sverweij/dependency-cruiser/issues/66); pydeps
  [#197](https://github.com/thebjorn/pydeps/issues/197), [#81](https://github.com/thebjorn/pydeps/issues/81).
- **Memory and speed.** dependency-cruiser [#1125](https://github.com/sverweij/dependency-cruiser/issues/1125)
  (every AST is held in memory), [#991](https://github.com/sverweij/dependency-cruiser/issues/991); Nx
  [#37989](https://github.com/nrwl/nx/issues/37989).
- **External tooling requirements.** Graphviz is needed by Madge images, code2flow, pydeps and Emerge (code2flow
  [#106](https://github.com/scottrogowski/code2flow/issues/106)).

**Implication [Recommendation]:** the leading tools' top issues are about **resolution correctness**, not
drawing. Code Compass's own measured resolution recall is 0–0.8% on modern TS, Python and Go
([evidence](evidence/README.md)), so today it would fail in exactly the ways users already complain about.

## 3. Code search and code intelligence

| Tool | Summary | Status / licensing |
|---|---|---|
| Sourcegraph | Code search, Deep Search, Batch Changes, MCP. The core repository went private in Aug 2024 ([DevClass](https://devclass.com/2024/08/21/sourcegraph-makes-core-repository-private-co-founder-complains-open-source-means-extra-work-and-risk/)). Cody Free and Pro ended 2025-07-23 ([blog](https://sourcegraph.com/blog/changes-to-cody-free-pro-and-enterprise-starter-plans)). Amp was spun out 2025-12-02 ([blog](https://sourcegraph.com/blog/why-sourcegraph-and-amp-are-becoming-independent-companies)). | Enterprise only, from about $16K/yr ([pricing](https://sourcegraph.com/pricing)) |
| GitHub code search and navigation | Default branch only, files ≤350 KiB, `symbol:` finds definitions only ([docs](https://docs.github.com/en/search-github/github-code-search/about-github-code-search)). Navigation is tree-sitter name matching, same repo only, under 100k files ([docs](https://docs.github.com/en/repositories/working-with-files/using-files/navigating-code-on-github)). [stack-graphs](https://github.com/github/stack-graphs) was archived 2025-09-09. | SaaS only |
| [OpenGrok](https://github.com/oracle/opengrok) | Cross-reference and search engine with VCS history | CDDL · ~5k★ · active |
| [Zoekt](https://github.com/sourcegraph/zoekt) | Trigram code search with symbol-aware ranking (ctags) | Apache-2.0 · ~2.1k★ · active |
| [SCIP](https://github.com/sourcegraph/scip) | Language-agnostic precise index protocol: scip-typescript, scip-python, scip-java and others | Apache-2.0 · active. **Useful as ground truth for an accuracy harness.** |

## 4. Visualisation and architecture understanding

| Tool | Summary | Status |
|---|---|---|
| CodeSee | Acquired by GitKraken 2024-05-14 ([blog](https://www.gitkraken.com/blog/gitkraken-launches-devex-platform-acquires-codesee)). The successor, "Codemaps", is early access only ([page](https://www.gitkraken.com/solutions/codemaps)). `codesee.io` did not resolve on 2026-12-10. | Standalone product gone |
| [GitDiagram](https://github.com/ahmedkhaleel2004/gitdiagram) | LLM-generated Mermaid architecture diagram for any GitHub repo; remote MCP server. ~19.6k★, MIT. Top complaints: invalid Mermaid ([#29](https://github.com/ahmedkhaleel2004/gitdiagram/issues/29), 70 comments), diagrams built from the file tree only ([#7](https://github.com/ahmedkhaleel2004/gitdiagram/issues/7)), token limits ([#1](https://github.com/ahmedkhaleel2004/gitdiagram/issues/1)), no local CLI ([#4](https://github.com/ahmedkhaleel2004/gitdiagram/issues/4)) | Very active |
| Understand (SciTools) and [OnBoard](https://scitools.com/onboard) | Commercial static analysis with 120+ graph types. OnBoard (about $3k/yr per project) turns that analysis into AI-guided, offline onboarding. **It is the closest commercial analogue to Code Compass's original pitch**, built on a real parser. Pricing sources conflict (**unverified**). | Active, commercial |
| [CodeCharta](https://github.com/MaibornWolff/codecharta) | 3D "code city" metric maps; imports from SonarQube, git log and Code Maat; CI `gate` command. BSD-3, ~600★ | Active |
| [Emerge](https://github.com/glato/emerge) | D3 dependency graphs with Louvain clustering; git metrics experimental. MIT, ~1.2k★ | Low activity |
| [CodeScene](https://codescene.com/pricing) | Behavioural analysis: hotspots, CodeHealth, change coupling, knowledge distribution. €18–27 per author per month; free for open source | Active, commercial |
| [code-maat](https://github.com/adamtornhill/code-maat) | VCS mining CLI (coupling, churn, authors). Its README says it "evolved into CodeScene" | Superseded |

## 5. Analysis and security engines (adjacent, not direct competitors)

| Engine | Notes relevant to Code Compass |
|---|---|
| [Semgrep](https://github.com/semgrep/semgrep) | LGPL-2.1 engine. The Semgrep-maintained rules moved to a restrictive license in Dec 2024, which led to the **Opengrep** fork ([InfoQ](https://www.infoq.com/news/2025/02/semgrep-forked-opengrep)). |
| [CodeQL](https://github.com/github/codeql) | The CLI license forbids use on non-open-source code without GitHub Advanced Security ([LICENSE](https://github.com/github/codeql-cli-binaries/blob/main/LICENSE.md)), so it cannot be embedded in a self-hosted tool. |
| [SonarQube](https://github.com/SonarSource/sonarqube) | LGPL-3.0. The free edition became "Community Build" in late 2024 ([blog](https://www.sonarsource.com/blog/better-free-sonarqube-experience/)). |
| [Joern](https://github.com/joernio/joern) | Code property graphs with a Scala DSL. Apache-2.0, ~3.7k★. Aimed at vulnerability researchers. |

**Implication [Recommendation]:** Code Compass should not try to become a SAST tool. The engines that are safe
to build on under their licenses are tree-sitter, oxc, SCIP, Zoekt and Joern (Apache/MIT).
