# 06 — Recommended Product Direction

> Inputs: the current state ([01](01-current-state-audit.md)), the product assessment ([02](02-product-assessment.md)),
> the competitive research ([03](03-competitive-research.md)) and the engine spike
> (`evidence/raw/spike-oxc-edges.jsonl`). An adversarial review of an earlier draft of this recommendation
> narrowed its scope (§5). Configuration, environment, secrets and infrastructure intelligence is
> **excluded from every direction**, because a sibling product covers it.

## 1. Directions considered

### A. Structural PR guard: diff-first dependency and architecture checks (**recommended**)
- **Problem:** a pull request changes the dependency structure (new module edges, cycles, layer crossings),
  but code review shows lines, not structure. Architecture erodes one unnoticed edge at a time.
- **Users:** teams of 3–50 engineers on JS/TS and/or Python, especially mixed monorepos. Also OSS maintainers
  reviewing outside PRs.
- **Value:** a zero-config PR comment and CLI that reports *only what this PR changed structurally*, with
  file:line evidence, and can gate CI.
- **Differentiation:**
  - **Measured resolution accuracy** that is published and non-circular.
  - **One tool for JS/TS and Python.** dependency-cruiser is JS-only; import-linter is Python-only.
  - **Inferred rules** at the merge-base, so no config file is needed to start.
  - **Config as data,** so it is safe on untrusted PRs. dependency-cruiser and Jest configs are executable JS.
- **Adoption potential:** moderate to high. It is recurring (every PR), visible to the whole team (comments),
  and easy to demo with one screenshot.
- **Feasibility: high.** The spike recovered 100% of compiler-resolved TS/JS edges on three repos (7,204
  edges, nest in 1.25 s) with off-the-shelf oxc. Python needs a custom resolver (§08).
- **Reusable code:** little. Keep the policies: drop ambiguous edges, resolve against the real file set, and
  validate URLs strictly. Keep the brand and theme tokens.
- **Architecture change:** a new local CLI and engine; the server and databases are removed (07).
- **Effort:** about 6–8 weeks to a credible public v0.1 for JS/TS + Python `diff` and `check` with the Action,
  for one full-time developer.
- **Maintenance:** moderate. Language resolvers need upkeep as ecosystems move (for example TS `paths`, PEP
  420).
- **Contribution potential:** high. Language analyzers, framework entry-point detectors, fixtures, output
  formats and CI integrations are independent units.
- **Why it might fail:**
  1. Teams do not care about structure until it hurts.
  2. code-review-graph or dependency-cruiser ship the same zero-config diff first.
  3. Noisy comments get the Action uninstalled.
  4. Python dynamic imports and `conftest` fixtures undermine "affected tests".

### B. Code graph for AI agents (MCP infrastructure)
- **Problem:** agents waste tokens scanning repos and miss cross-file relationships.
- **Users:** Claude Code, Cursor and OpenCode users.
- **Value:** structured lookups (callers, impact, relevant files) over MCP.
- **Differentiation: weak.** At least eight active projects, three above 30k★ (codebase-memory-mcp,
  GitNexus, code-review-graph), already ship this with 30–165 grammars (03 §7). The research also shows
  limited end-to-end gains from graphs for strong models (03 §9).
- **Adoption potential:** high star velocity in the category, but very crowded. A late, weaker entrant would
  struggle.
- **Feasibility:** high (same engine as A).
- **Reusable code:** little.
- **Effort:** about 4–6 weeks for parity, which would not be differentiation.
- **Maintenance:** high (fast-moving MCP ecosystem and client quirks).
- **Contribution potential:** high.
- **Why it might fail:** commoditised; agents keep improving at grep plus read. **Keep it only as a secondary
  interface on A's index** (`code-compass mcp`), not as the product.

### C. Repository onboarding assistant (fix and improve the current RAG product)
- **Problem:** understanding an unfamiliar repo.
- **Users:** new joiners and OSS contributors.
- **Value:** Q&A with citations, guided tours.
- **Differentiation: none against free DeepWiki or Code Wiki**, which have better models and zero setup;
  DeepWiki-Open has ~18.6k★ for self-hosting. SciTools OnBoard is a commercial, parser-grounded version.
- **Adoption potential:** low for this project.
- **Feasibility:** medium (P0 fixes plus better retrieval).
- **Reusable code:** most of the current repo.
- **Effort:** about 3–4 weeks to make it reliable.
- **Maintenance:** high (LLM providers, prompt drift, four services).
- **Contribution potential:** low to medium.
- **Why it might fail:** episodic use; replaced by the assistant the developer already has.

### D. Open-source behavioural hotspots (churn × complexity × coupling)
- **Problem:** finding the 5% of files where change risk concentrates.
- **Users:** tech leads and managers.
- **Value:** a CodeScene-like analysis for free.
- **Differentiation:** real, since CodeScene is paywalled and code-maat is superseded. But the buyers are not
  the developers who install CLIs, and code-maat's decline suggests weak standalone pull.
- **Adoption potential:** low to moderate.
- **Feasibility:** high (git log mining).
- **Reusable code:** none.
- **Effort:** about 3 weeks.
- **Maintenance:** low.
- **Contribution potential:** medium.
- **Why it might fail:** weak recurring loop; misread as a productivity metric. **Fold a light version into A**
  as a first-run report (`code-compass hotspots`).

### E. Monorepo/package intelligence (Nx- and Turbo-like graphs)
- **Differentiation:** none. Nx and Turborepo (≈30k★ each) own the package and task level for JS monorepos.
  Not pursued.

## 2. Scoring (1 = poor, 5 = strong; weights reflect a small OSS team)

| Criterion (weight) | A. PR guard | B. Agent graph | C. Onboarding RAG | D. Hotspots |
|---|---|---|---|---|
| Recurring developer value (3) | 5 | 3 | 2 | 2 |
| Differentiation (3) | 4 | 1 | 1 | 3 |
| Hard to replicate with a prompt (2) | 5 | 3 | 1 | 4 |
| Feasibility with evidence (2) | 4 | 4 | 3 | 5 |
| Maintenance burden, inverted (1) | 3 | 2 | 1 | 4 |
| Contribution surface (1) | 5 | 4 | 2 | 3 |
| Demoable in under a minute (1) | 5 | 3 | 3 | 4 |
| **Weighted total (max 65)** | **58** | **36** | **24** | **46** |

The weighted totals are the sums of each score multiplied by its row weight.

## 3. Recommendation

**Direction A, with B and D as thin interfaces over the same engine.** The core is a local-first,
deterministic analysis engine. Its first and main use is a **structural diff of a pull request**.

### One-sentence definition

> **Code Compass shows how a pull request changes your codebase's structure: the new dependencies,
> cycles and layer crossings it introduces, and which modules and tests sit downstream, for JavaScript,
> TypeScript and Python.**

### What changes, concretely

| From | To |
|---|---|
| Web app over a cloned public GitHub URL | `npx code-compass` on your own checkout, plus a GitHub Action |
| MongoDB, Neo4j, Redis, LLM | One process. Optional cache file `.code-compass/cache.sqlite`. No network |
| Regex parser, 4 languages, edge recall 0–92% | oxc (JS/TS) and tree-sitter (Python) with real resolvers; target ≥ 0.98 edge precision and recall against compiler truth, **published** |
| LLM prose answers | Deterministic findings with file:line evidence; exit codes for CI |
| Whole-repo force graph | Folder-collapsed map, diff view, DSM (19) |
| "Chat with repo" | Removed from main (tagged `v0-rag`). Agents can query the index via MCP later |

### Why this is not a gratuitous rewrite

The brief asks for strong evidence before recommending a rewrite. The evidence:

1. **The defect is in the core.** The parser and resolver are the product's foundation, and they recover
   0–0.8% of internal edges on modern TS, Python and Go (01 §4.2). Patching the regex cannot reach the
   accuracy that off-the-shelf parsers reach out of the box (1.0 / 1.0 in the spike).
2. **The architecture is sized for a different product.** Four stateful services exist to serve RAG chat,
   which is the commoditised part (03 §6).
3. **Little would be thrown away.** About 5.8k lines, no tests, no users, no license, and no external API
   consumers. The cost of change is at its lowest point.
4. **Incremental path considered and rejected:** swapping in tree-sitter inside the current pipeline still
   leaves Neo4j, Mongo, Redis, the LLM, the server-side clone model, public-GitHub-only input and the
   lifecycle bugs. That is more work than starting the engine cleanly, and the result is still direction C.

## 4. Principles for the product

1. **Deterministic first.** No LLM in the analysis path. AI is not used where static analysis gives a
   checkable answer.
2. **Local-first and offline.** Code never leaves the machine. No telemetry by default.
3. **Evidence on every finding.** File, line, import text and resolution path.
4. **Honest confidence.** Every edge is `resolved`, `inferred` or `unresolved`, and unresolved imports are
   reported, never silently dropped.
5. **Quiet by default.** No comment when nothing structural changed. Baselines, so old violations do not fail
   new PRs.
6. **Config is data.** JSON/TOML/YAML only. No executable configuration.
7. **Accuracy is a published, regression-tested number** (13, 18).

## 5. Changes made after the adversarial review

| Earlier draft | After review | Why |
|---|---|---|
| JS/TS, Python **and Go** in v1 | **JS/TS + Python in v1; Go in v2 through `go list`** | The Go compiler already forbids import cycles and enforces `internal/`; `go list` gives exact graphs |
| tree-sitter for everything | **oxc-parser + oxc-resolver for JS/TS**, tree-sitter for Python | Speed and correct TS semantics (type-only, re-exports); spike: 100% agreement with tsc |
| Module graph "high precision", symbols optional | **Barrel re-export tracing is mandatory** in v1 | Without it, everything depends on `index.ts` |
| Keep the RAG stack as legacy | **Tag `v0-rag` and remove it from main** | Its false README claims hurt an accuracy-led pitch |
| Five commands at launch | **`diff` and `check` first**, then `impact`, `hotspots`, `mcp`, `serve` | One maintainer, no tests yet |
| Diff against the base branch tip | **Diff against the merge-base** | Otherwise the PR is blamed for other people's merges |
| SCIP as a user-facing precise mode | **SCIP and compilers only as test ground truth** | They need a working build, which CI cannot guarantee |
