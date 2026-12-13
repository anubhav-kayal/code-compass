# 15 — Phased Roadmap

> **Assumptions:** one full-time developer, with contributors joining after the public beta. You asked that
> engineering time not constrain the plan, so phases are sized for **quality gates, not dates**. A phase
> ends when its exit criteria are met. Calendar dates start Monday 2026-12-14 and are indicative only.
> Ticket IDs refer to [16](16-backlog.md).
>
> **Revision 2026-12-13.** Phases 0 and 1 are built (`feat/core-engine`). You added two decisions (17 D-13,
> D-14): Code Compass also ships as a **VS Code extension**, built right after the GitHub Action and before
> Python, and the UI follows a **GitHub-native** style (19 §5). A hardening phase (1b) comes first, because a
> re-read of the engine found gaps that agreement with the TypeScript resolver cannot reveal
> (`evidence/engine-verification-2026-12.md`). Build order:
>
> 1. Engine hardening (1b) · 2. GitHub Action · 3. Cache, incremental engine, LSP server and the VS Code
> extension MVP · 4. Python · 5. `init`, rules, baseline, `explain`, `doctor` · 6. v0.1 (npm, Action,
> extension) · 7. Phase 4: one viewer bundle for `serve`, the HTML report and the VS Code webview.

```mermaid
gantt
  title Code Compass roadmap (indicative, revised 2026-12-13)
  dateFormat YYYY-MM-DD
  axisFormat %b %d
  section Done
  Phase 0 reset + Phase 1 JS/TS engine           :done, p01, 2026-12-08, 5d
  section Phase 1b · Hardening
  engine re-verification (E1–E12, oracles)       :p1b, 2026-12-14, 14d
  section Phase 2 · Diff MVP
  GitHub Action                                  :p2c, after p1b, 7d
  cache + incremental engine                     :p2e, after p1b, 10d
  LSP server + VS Code extension MVP             :p2v, after p2e, 15d
  lang-python                                    :p2a, after p2v, 20d
  init + rules + baseline + explain/doctor       :p2b, after p2a, 15d
  Open alpha (Action + extension)                :p2d, after p2c, 45d
  section Phase 3 · Public beta
  docs + accuracy table + HTML report            :p3a, after p2b, 21d
  v0.1 launch (npm, Action, Marketplace, Open VSX) :milestone, p3m, after p3a, 0d
  section Phase 4 · Viewer & breadth
  one viewer: serve, HTML report, VS Code webview :p4, after p3m, 45d
  impact, SARIF, hotspots, mcp, Go, entry detectors :p4b, after p3m, 45d
  section Phase 5 · v1.0
  stability, schema freeze, gates                :p5, after p4, 30d
```

## Phase 0: Reset and stabilise

| | |
|---|---|
| **Objective** | Make the repository honest and legally usable. Freeze the old product. Start collecting demand evidence |
| **Deliverables** | LICENSE (MIT) · README rewritten to the current truth plus the new direction · `v0-rag` tag (no safety patch: there are no users, 17 D-2) · removal of `server/`, `client/` and `docker-compose.yml` from main · `.gitignore` with `._*` · SECURITY / CONTRIBUTING / CODE_OF_CONDUCT · issue and PR templates · demand-evidence programme started (18 §4) |
| **Dependencies** | None |
| **Risks** | None for users: you confirmed there are none (17 A-7). The tag preserves the old code |
| **Effort** | S (≈ 1 week) |
| **Exit criteria** | A fresh clone contains no false claims · LICENSE present · E3 segment sample done · E2 replay running (18 §4) |
| **Tickets** | CC-001…CC-008 |

## Phase 1: Engine foundations

| | |
|---|---|
| **Objective** | A JS/TS module graph that matches compiler ground truth, with tests and CI from day one |
| **Deliverables** | Workspace skeleton (07 §4) · `core`: snapshot source (worktree + `git cat-file --batch`), filters, graph, Tarjan, folder condensation · `lang-js` with oxc + resolver + workspaces + barrel attribution · fixture corpus and accuracy harness in CI (13) · fact cache plus worker pool · `check --format json` |
| **Dependencies** | Phase 0 |
| **Risks** | Barrel attribution edge cases (`export *` collisions); oxc API churn (pin versions, wrap behind the plugin interface) |
| **Effort** | L (≈ 4–5 weeks) |
| **Exit criteria** | JS/TS edge P ≥ 0.99, R ≥ 0.98 on all JS/TS fixtures · synthetic suite green · nest `check` cold ≤ 3 s · determinism tests pass |
| **Tickets** | CC-010…CC-022 |

## Phase 1b: Engine hardening (added 2026-12-13)

| | |
|---|---|
| **Objective** | Prove the engine is excellent on repos unlike the first three, not only that it agrees with `tsc` |
| **Deliverables** | Fixes E1–E12 (16, CC-100…CC-111) · snapshots outside the repo, no hooks or LFS · rename-aware diff · runtime oracle beside the TypeScript oracle · fixtures: Vite alias app, pnpm `exports` monorepo, Next.js app, CJS library with sibling `.d.ts`, VS Code · robustness and determinism suites · 20 labelled PRs · verification report |
| **Dependencies** | Phase 1 |
| **Risks** | Oracle disagreement that needs manual triage; fixture repos that move (pin SHAs) |
| **Effort** | M (≈ 2 weeks) |
| **Exit criteria** | Edge P and R ≥ 0.995 on every fixture after triage · 0 crashes in the robustness suite · finding precision ≥ 0.9 on 20 labelled PRs · byte-identical JSON across runs |
| **Tickets** | CC-100…CC-115 |

## Phase 2: Structural diff MVP and open alpha

| | |
|---|---|
| **Objective** | `diff` that is useful and quiet on real PRs, in JS/TS and Python, delivered as an Action **and in VS Code** |
| **Order** | Action → cache and incremental engine → LSP server and VS Code extension MVP → `lang-python` → `init`/rules/baseline |
| **Deliverables** | VS Code extension MVP: status bar, Problems diagnostics on import lines, "Structural changes" tree, import hovers, commands, settings (12 §8, CC-120…CC-128) · `lang-python` (08 §4.2) · analyses (10 §3) · `diff`, `check`, `init`, `explain`, `doctor` · `compass.json` + JSON Schema · baseline · terminal/json/md output · GitHub Action (comment upsert, check run, cache) · labelled PR set (13 §4) · open alpha: your repos plus public repos that opt in, feedback from comment reactions (18 §4 E6) |
| **Dependencies** | Phase 1; the day-30 evidence gate (18 §3) |
| **Risks** | Python layout variety (**highest technical risk**); noise in inferred layering; fork-PR permissions |
| **Effort** | L (≈ 5–6 weeks plus 3 weeks alpha) |
| **Exit criteria** | Extension: warm on-save update ≤ 300 ms and server ≤ 300 MB on nest; integration tests green on Linux, macOS and Windows · Python edge P ≥ 0.97, R ≥ 0.95 · labelled PRs: finding precision ≥ 0.9, quiet rate ≥ 70% · alpha: ≥ 60% of comments rated useful · no "wrong" finding left unfixed |
| **Tickets** | CC-030…CC-052, CC-120…CC-128 |

## Phase 3: Public beta (v0.1)

| | |
|---|---|
| **Objective** | A public release that a stranger can adopt in 5 minutes and trust |
| **Deliverables** | Docs site (12 §6) · README accuracy table generated by CI · single-file HTML report (Diff + Map + DSM, 19) · SARIF output · npm and Action releases with immutable tags · VS Code extension on the Marketplace and Open VSX as platform-specific VSIX packages (CC-127) · launch post with reproducible accuracy method (14 §4) |
| **Dependencies** | Phase 2 exit |
| **Risks** | Launch noise without retention; comparison claims challenged (mitigate: reproducible, reviewed by maintainers) |
| **Effort** | M (≈ 3 weeks) |
| **Exit criteria** | v0.1 published · 100 repos with the Action within 90 days (10 §10) · false-positive reports ≤ 5 per 100 comments |
| **Tickets** | CC-060…CC-070 |

## Phase 4: Viewer and breadth

| | |
|---|---|
| **Objective** | Exploration UI for deeper investigation; more ecosystems; agent access |
| **Deliverables** | One viewer bundle used by `serve`, the HTML report and a **VS Code webview** (Map, Diff, Impact, DSM, Rules; 19; CC-129) · `impact` · `hotspots` · `mcp` (read-only) · Go plugin via `go list` · framework entry detectors · GitLab output · pre-commit hook · PyPI shim |
| **Dependencies** | Phase 3; contributor intake |
| **Risks** | Scope creep into "everything graph" (guard: every feature must serve diff/check users) |
| **Effort** | XL (≈ 2–3 months, partly parallel with contributors) |
| **Exit criteria** | Viewer: axe 0 serious issues, 20k-file map interactive ≤ 1.5 s · Go edge accuracy = `go list` · 30-day Action retention ≥ 60% |
| **Tickets** | CC-080…CC-099 |

## Phase 5: v1.0

| | |
|---|---|
| **Objective** | Stability commitments |
| **Deliverables** | JSON schema v1 frozen · plugin API v1 · accuracy gates at v1.0 levels (08 §8) · performance targets at v1.0 (11 §4) · standalone binaries · governance (co-maintainers per plugin) |
| **Exit criteria** | All v1.0 gates green for two consecutive releases · ≥ 3 active external maintainers |

---

## 7-day plan (from 2026-12-14)

Phases 0 and 1 are already built, so the first week is hardening (1b).

| Day | Work | Output |
|---|---|---|
| 1 | Planning docs revised for the extension and the GitHub-native UI | This revision |
| 1–2 | Snapshots outside the repo, hooks and LFS off, adjacency once per diff | CC-100, CC-101, CC-109 |
| 2–3 | Resolver fixes: unknown bare specifiers, workspaces, `exports`, `.d.ts` siblings, case mismatch, query suffixes | CC-102…CC-107 |
| 3–4 | Rename-aware diff, `import = require`, test-only packages, per-name type flags | CC-104, CC-108, CC-110, CC-111 |
| 4–5 | New fixtures, runtime oracle, robustness and determinism suites, VS Code timing, 20 labelled PRs | CC-112…CC-115 |
| 5 | Verification report; prototype restyled to GitHub-native | Report, 19 §5 |

## 30-day plan

- Phase 1b complete: accuracy CI green on ky, express, nest, an alias-heavy Vite app, a pnpm workspace,
  a Next.js app and a CJS library; VS Code timed.
- GitHub Action posting the comment on a sandbox repo; cache and incremental engine started.
- `check --format json` works on all JS/TS fixtures; determinism and cache transparency tests pass.
- Demand evidence E1–E3 written up (18 §4). **Gate (18 §3):** the direction is decided (17 D-1); the
  evidence sets the launch scope (mixed repos or Python first) and whether inferred layering is on by default.
- `lang-python` design spike: resolver on flask, a Django project and a FastAPI app, with both oracles.

## 60-day plan

- LSP server and VS Code extension MVP in daily use on the Code Compass repo and your repos.
- Phase 2 build complete: Python plugin meets the gates; `diff`, `check`, `init`, `explain`, `doctor`;
  rules and baseline; Action in a sandbox repo.
- Labelled PR set (100 PRs, 5 repos) with precision and quiet rate measured and published internally.
- Open alpha on your repos and on public repos that opt in; weekly noise triage from reactions and issues.
- Dogfooding: the Code Compass repo runs its own Action.

## 90-day plan

- Alpha exit criteria met; v0.1 released (npm, Action, VS Code extension on the Marketplace and Open VSX);
  docs site; HTML report; SARIF.
- Launch post with reproducible accuracy method; community channels (14 §4).
- First external contributions merged (entry detectors, fixtures).
- Phase 4 planning refreshed from alpha and beta feedback. Viewer work starts.
