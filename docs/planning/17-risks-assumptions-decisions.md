# 17 — Risks, Assumptions and Decisions

> **Likelihood/Impact:** L/M/H. Risks are reviewed at each phase exit (15). Decisions are recorded as
> lightweight ADRs. Once the repository is restructured, each becomes a file in `docs/adr/`.

## 1. Risks

| ID | Risk | L | I | Signal to watch | Mitigation |
|---|---|---|---|---|---|
| R-1 | **Teams do not care about structure until it hurts.** The diff comment is ignored, so retention is low | M | H | Alpha "useful" rate < 60%; Action uninstalls | Retrospective replay before building (CC-008, 18 §4); quiet by default; reversals and new cycles only as warnings; kill or reshape at decision D-1 |
| R-2 | **A competitor ships the same thing first** (code-review-graph adds layering; dependency-cruiser adds a zero-config PR delta; a Python tool adds a JS plugin) | M | M | Release notes of 03 §7 tools, checked monthly | Differentiate on published accuracy and cross-language support. Being second with better accuracy is still viable in a category with complaints about correctness (03 §2) |
| R-3 | **Python resolution is harder than expected** (custom `sys.path` hacks, monorepos with several `pyproject`s, generated code) | H | H | Python recall < 0.95 on new fixtures | Two oracles; `ambiguous`/`unresolved` reported honestly; `roots` override in config; publish the Python numbers even when lower |
| R-4 | **Noise:** inferred layering or hub edges fire too often on real repos | M | H | Quiet rate < 70% on the labelled set | Spike already removed four noise sources (10 §8); thresholds tuned on the labelled set; baseline |
| R-5 | **Barrel attribution bugs** produce wrong edges, which is worse than coarse edges | M | H | Synthetic suite failures; false-positive reports | Keep both raw and attributed edges; property tests; `explain` shows the chain |
| R-6 | **Name confusion** with `codecompass` (an AI MCP navigation tool on npm) and other "Code Compass" products | M | L | Misdirected issues and searches | Consistent hyphenated name; clear tagline; consider a rename before v0.1 if confusion appears in issues or search |
| R-7 | **oxc API churn** (pre-1.0 parser, 0.x versions) | M | M | Breaking changes in minor releases | Pin exact versions; isolate behind the `LanguagePlugin` interface; upgrade with the accuracy gate |
| R-8 | **Maintainer bandwidth**: a single maintainer is a bus factor of 1 | H | H | Issue backlog age | Plugin architecture for contributors; strict scope (09 §4); co-maintainers per plugin (14 §5) |
| R-9 | **GitHub Action permission model** limits comments on fork PRs | H | L | Fork PRs without comments | Job summary fallback; documented; no `pull_request_target` workaround |
| R-10 | **Performance on very large monorepos** (> 50k files) | L | M | Bench on VS Code-class repos | Path filters; worker pool; incremental resolution later (11) |
| R-11 | **Over-trust:** users treat "likely affected tests" as complete and skip tests | M | M | Bug reports after skipped tests | Label "likely"; publish recall; never suggest skipping CI |
| R-12 | **Licence compatibility of UI dependencies**: `elkjs` is EPL-2.0 OR GPL-3.0-or-later | M | L | Licence scan in CI | Prefer MIT layout (`@dagrejs/dagre`) for the default layered layout; if ELK is used, ship it unmodified as a separate module and comply with EPL-2.0 notice requirements (legal check before release) |
| R-14 | **Native modules per platform** in the VS Code extension: oxc ships N-API binaries, so one VSIX per target is needed | M | M | Install failures on a platform | `vsce package --target` per platform in CI; smoke-test each VSIX; WASM builds as a fallback |
| R-15 | **Two stores to maintain** (Marketplace and Open VSX) and editor API churn | M | L | Failed publishes; deprecation notices | Publish both from one CI job; pin `engines.vscode`; keep the extension thin (logic lives in the LSP server) |
| R-16 | **Editor performance**: a slow analysis makes the editor feel broken | M | H | Update after save > 300 ms on nest; user reports | Analysis in a separate server process; incremental head graph; debounce on save |
| R-13 | **No direct user research** (D-12). Evidence from public behaviour misses motivation, buying blockers and private-repo teams | M | M | Alpha reactions disagree with the replay (E2 vs E6) | Six evidence sources (18 §4); measure behaviour, not opinion; revisit if interviews become possible |

## 2. Assumptions

| ID | Assumption | Status | How to validate |
|---|---|---|---|
| A-1 | Structural regressions in PRs are common enough to matter | **Partly measured.** 13% of commits in nest and ky change production edges; 1 reversal in 121 commits (10 §8) | Labelled PR set across 5 repos (CC-047) |
| A-2 | Developers will act on a PR comment about structure | Unvalidated | Retrospective replay later-fixed rate (18 §4 E2); manual review comments (E1); alpha reactions (E6) |
| A-3 | Mixed JS/TS + Python repos are a meaningful segment | Unvalidated **[Hypothesis]** | Language sample of 1,000 public repos (18 §4 E3); GitHub search counts for repos with both `package.json` and `pyproject.toml` |
| A-4 | oxc resolution matches compiler truth on modern TS | **Measured** 1.000/1.000 on 7,205 edges (ky, express, nest) with the shipped engine. A 2026-12-13 code review found cases the TypeScript oracle cannot reveal (CC-100…CC-111) | Wider fixtures plus a runtime oracle (CC-112, CC-113) |
| A-5 | Local-first and no telemetry is an adoption advantage | Judgement, consistent with category leaders (03 §7) | Launch feedback; issues |
| A-6 | Engineering time is not the binding constraint (your instruction) | Given | — |
| A-7 | No current users depend on the v0 web app | **Confirmed by you** (2026-12-10): no users | — |
| A-8 | Config, env, secrets and infra intelligence are served by a sibling product | Given (your instruction) | — |

## 3. Decisions

| ID | Decision | Status | Rationale | Revisit when |
|---|---|---|---|---|
| **D-1** | **Direction:** structural PR guard (`diff`) as the core; agent graph and hotspots as thin interfaces (06) | **Decided** (you, 2026-12-10) | Scoring 58 vs 44/35/23 (06 §2); spike evidence (10 §8) | Demand evidence contradicts A-2 (replay later-fixed rate < 10%, 18 §4), or alpha < 40% useful |
| D-2 | **Retire the RAG stack from main** (tag `v0-rag`) rather than maintain it | **Decided** (you, 2026-12-10). There are no users, so the v0 safety patch (CC-007) is dropped | False claims hurt an accuracy-led pitch; four services for a commoditised feature (06 §3) | — |
| D-3 | **Storage:** in-memory graph plus `node:sqlite` fact cache; no graph DB | Proposed | Size analysis (07 §6). `node:sqlite` is marked **Stable** in current Node docs. Node v26.7 exports `DatabaseSync` (the class was later renamed `Database`, with `DatabaseSync` kept as a deprecated alias), so code must use `DatabaseSync` for compatibility. Confirm the minimum Node version without a flag before setting `engines` | `node:sqlite` problems on Windows/CI → JSONL cache fallback |
| D-4 | **Parsers:** oxc for JS/TS; tree-sitter (WASM) for Python; `go list` for Go | Proposed | Spike accuracy; no native builds (the v0 tree-sitter build fails on Node 26) | oxc instability (R-7) |
| D-5 | **Licence:** MIT | **Decided** (you, 2026-12-10) | Ecosystem norm (dependency-cruiser, Madge, oxc, tree-sitter all MIT); maximises adoption | Patent concerns → Apache-2.0 |
| D-6 | **Configuration is data-only**, and rules are read from the base ref in CI | Proposed | Safe on untrusted PRs (05 §3) | — |
| D-7 | **Compiler and SCIP backends are test oracles only**, not user-facing modes | Proposed | They require a working build, which CI cannot guarantee | Users ask for symbol-precise impact and accept the setup |
| D-8 | **Diff base is the merge-base**, not the base branch tip | Proposed | Avoids blaming a PR for changes merged meanwhile | — |
| D-9 | **No LLM in the analysis path** | Proposed | Determinism, CI gating, trust | After v1.0, an opt-in local summary may be considered (09 #32) |
| D-10 | **Viewer stack:** React + React Flow (MIT) for the folder map; canvas for the DSM; Sigma.js (MIT) only for very large overviews; layout via dagre (MIT) by default | Proposed | Licences checked on npm 2026-12-10 (React Flow `@xyflow/react` 13.0.3 MIT; sigma 4.0.6 MIT; elkjs 0.12.2 EPL-2.0/GPL-3.0); React Flow docs show sub-flows (`parentId`) and dagre/elk layouts | Layout quality issues → evaluate ELK with legal review (R-12) |
| D-11 | **Out of scope:** config/env/secrets/infra intelligence; hosted SaaS; accounts | Decided | Sibling product; no demand evidence (05 §5) | — |
| D-13 | **VS Code extension** as a first-class surface, built right after the GitHub Action and before Python; an LSP server plus a thin client; Marketplace and Open VSX | **Decided** (you, 2026-12-13) | Developers see structural changes while writing, not only at review; LSP keeps other editors open | Extension usage far below Action usage after the alpha |
| D-14 | **UI style: GitHub-native** (simple, classic, clean): Primer-like tokens, system fonts, underline tabs, boxes and tables; the editor's own theme inside VS Code. Replaces the Linear-style choice of 2026-12-10 | **Decided** (you, 2026-12-13) | The UI should look at home where it is seen: GitHub PRs and VS Code (19 §5) | — |
| D-12 | **No interviews.** Demand evidence comes from public behaviour, a retrospective replay, dogfooding and alpha reactions (18 §4) | **Decided** (you, 2026-12-10) | Interviews are not available | Interviews become possible |

## 4. Open questions

1. *(Answered by 18 §4 E3.)* Is there a real segment of **mixed** JS/TS + Python repos that will adopt first (A-3), or should
   v0.1 lead with Python alone, where the PR-delta gap is widest?
2. Should **inferred layering** be on by default, or only after `init`? The spike suggests it is quiet
   enough (1 hit in 121 commits), but one repo pair is not enough.
3. Is the name "Code Compass" an asset or a liability given R-6?
4. What depth or boundary is the right default for folders in monorepos: package boundary or depth 2?
