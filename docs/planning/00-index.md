# Code Compass: audit and plan

> Branch `docs/planning-audit`, written 2026-12-10. **No application source was modified**; every commit
> touches `docs/planning/**` only. Claims are labelled **[Verified]** (read in code), **[Measured]** (run;
> raw output in [`evidence/`](evidence/README.md)), **[Hypothesis]** or **[Recommendation]**.

## Executive summary

**Where it stands.** Code Compass is a "chat with a GitHub repo" web app: Express, React, MongoDB, Neo4j,
Redis and an LLM, around a regex parser.

**Measured against compiler ground truth, the parser recovers 0% of internal module edges** on modern
TypeScript (ky), Python (flask) and Go (cobra), and 0.8% on nest (01 §4.2). The rest of the system fails too:
- **Indexing:** reindexing duplicates every chunk, and deleting a repo leaves its data behind. A single empty
  `__init__.py` fails a whole Python repo.
- **Chat:** answers come from 5 × 500 characters of code. In a measured run, the prompt was truncated so
  the question never reached the model.
- **Graph view:** it freezes the browser for about 72 s on nest, then draws no edges.
- **Project basics:** there is no licence, no tests and no CI, and the README describes features that do
  not exist (01, 05, 19 §1).

**What the market says.** "Chat with a repo" is free and saturated (DeepWiki, Code Wiki). "Code graph over
MCP for agents" has several projects above 30k★. The unmet needs, taken from those tools' own issue
trackers, are:
- correct resolution (aliases, workspaces, barrels, NodeNext `.js`);
- readable large graphs;
- one structural check that covers JS/TS and Python;
- honest accuracy numbers (03).

**Recommendation.** Retire the RAG stack (tag `v0-rag`) and rebuild Code Compass as a **local-first,
deterministic structural-analysis CLI and GitHub Action**. Its core is `code-compass diff`, which reports how
a pull request changes dependency structure:
- layering reversals, new cycles and new area dependencies;
- likely affected tests;
- unresolved imports.

Every finding comes with file:line evidence and published accuracy (06, 10).

> **Code Compass shows how a pull request changes your codebase's structure: the new dependencies, cycles
> and layer crossings it introduces, and which modules and tests sit downstream, for JavaScript, TypeScript
> and Python.**

**Why this is credible, with evidence gathered during this audit:**
- An oxc-parser + oxc-resolver spike matched the TypeScript compiler on **7,204 of 7,204 edges** (ky,
  express, nest). It parsed and resolved nest in 1.25 s, and VS Code (16,787 files) in about 6 s of
  parse+resolve (08 §1, 11 §2).
- A structural-diff spike over **121 real commits** was quiet on 87% of them. It found one genuine layering
  reversal, ky `7f0137d` (`source/errors → source/utils`, against 8 existing imports the other way), and
  produced no false "new cycle" findings after classification (10 §8).
- A clickable prototype built on that real data passes axe-core with **0 violations** across 25
  view/theme/repo runs ([`ui/prototype.html`](ui/prototype.html), 19).

**What is still unproven:**
- whether teams will act on a structural PR comment;
- whether the mixed JS/TS + Python segment is real;
- how hard Python resolution is in the wild.

The 30-day plan gathers that evidence before heavy investment, by replaying `diff` on 1,000 merged public
PRs, mining reviewers' own structural comments, and a labelled set of 100 PRs (no interviews: 17 D-12), with explicit kill and pivot criteria (17 D-1, 18 §3).

**Out of scope by decision:** configuration, environment variables, secrets and infrastructure intelligence
(a separate product); hosted SaaS; LLM features in the analysis path.

## Reading guide

| If you want… | Read |
|---|---|
| The decision in 10 minutes | This page, then [06](06-product-direction.md) and [10](10-killer-feature.md) |
| What is wrong today, with proof | [01](01-current-state-audit.md), [05](05-technical-debt-and-security-audit.md), [evidence](evidence/README.md) |
| The market | [03](03-competitive-research.md), [02](02-product-assessment.md) |
| What to build and how | [07](07-target-architecture.md), [08](08-analysis-engine-plan.md), [11](11-performance-scalability-plan.md), [12](12-developer-experience-plan.md), [13](13-testing-strategy.md) |
| The UI | [19](19-ui-plan.md) and the [prototype](ui/prototype.html) |
| What to do next week | [15](15-roadmap.md) (7-day plan), [16](16-backlog.md) |
| How we will know | [18](18-success-criteria.md), [17](17-risks-assumptions-decisions.md) |

## Documents

| # | Document | Contents |
|---|---|---|
| 01 | [Current state audit](01-current-state-audit.md) | Feature inventory (claimed vs real), indexing, parser accuracy, graph, chunking and retrieval findings |
| 02 | [Product assessment](02-product-assessment.md) | The 14 usefulness questions answered; reframed problem; non-goals |
| 03 | [Competitive research](03-competitive-research.md) | Static analysis, search, visualisation, AI and MCP tools; documented complaints; research; gaps |
| 04 | [Existing architecture](04-existing-architecture.md) | Deployment, modules, data model, flows, cross-cutting concerns |
| 05 | [Technical debt and security](05-technical-debt-and-security-audit.md) | Threat model, SEC-1…12, TD-1…22, classification, the "do not do yet" list |
| 06 | [Product direction](06-product-direction.md) | Five directions, scoring, the recommendation, the case for the rewrite |
| 07 | [Target architecture](07-target-architecture.md) | Components, `diff` flow, packages, interfaces, migration |
| 08 | [Analysis engine plan](08-analysis-engine-plan.md) | Techniques evaluated, what is knowable, IR, resolvers, barrels, confidence, plugin API, accuracy gates |
| 09 | [Prioritisation matrix](09-prioritization-matrix.md) | P0–P4 for 32 items; remove/simplify/postpone |
| 10 | [Killer feature](10-killer-feature.md) | `diff` spec, sample comment, 121-commit spike, validation plan |
| 11 | [Performance and scalability](11-performance-scalability-plan.md) | Baselines (v0 and spike), optimisations, targets, benchmark suite |
| 12 | [Developer experience](12-developer-experience-plan.md) | First run, CLI spec, config, Action, distribution, docs |
| 13 | [Testing strategy](13-testing-strategy.md) | Layers, synthetic cases, oracles, fixtures, labelled PRs, property tests |
| 14 | [Open-source adoption](14-open-source-adoption.md) | Preconditions, README, launch stages, governance, honest metrics |
| 15 | [Roadmap](15-roadmap.md) | Phases 0–5 with exit criteria; 7/30/60/90-day plans |
| 16 | [Backlog](16-backlog.md) | 75 tickets with acceptance criteria |
| 17 | [Risks, assumptions, decisions](17-risks-assumptions-decisions.md) | R-1…12, A-1…8, D-1…11, open questions |
| 18 | [Success criteria](18-success-criteria.md) | Quality and adoption targets, decision gates, demand evidence without interviews |
| 19 | [UI plan](19-ui-plan.md) | Surfaces, IA, screens, visual system, rendering budgets, accessibility gate |

## Decisions (2026-12-10)

| | Decision | Consequence |
|---|---|---|
| D-1 | **Direction confirmed:** structural PR guard (`diff`) as the core | 07 onward is the plan of record |
| D-5 | **Licence: MIT** | The first commit of Phase 0 |
| D-2 | **Retire v0 from main.** There are no users | The v0 safety patch (CC-007) is dropped |
| D-12 | **No interviews** | Demand evidence comes from public behaviour, a replay of merged PRs, dogfooding and alpha reactions (18 §4) |

## Decisions (2026-12-13)

| | Decision | Consequence |
|---|---|---|
| D-13 | **VS Code extension** as a first-class surface, right after the GitHub Action and before Python | New Phase 2 work (15, CC-120…CC-129); LSP server + thin client; Marketplace and Open VSX (12 §9) |
| D-14 | **GitHub-native UI**: simple, classic, clean | 19 §5 rewritten; the prototype restyled; the editor's theme inside VS Code |
| — | **Engine hardening first** (Phase 1b) | A re-read of the engine found 12 issues the TypeScript oracle cannot reveal (CC-100…CC-115) |

## Housekeeping notes

- The repo lives on an exFAT volume, so macOS creates `._*` AppleDouble files everywhere, including in
  `.git/objects/pack/`. Git warns on every command, and the v0 indexer even indexes them. Run
  `dot_clean -m .` in the repo (or move it to APFS) and add `._*` to `.gitignore` (TD-21). This audit did not
  delete them.
- A Homebrew `mongod` on this machine listens on `127.0.0.1:27017` and shadows the docker MongoDB. Its
  existing databases were not modified (evidence README).
