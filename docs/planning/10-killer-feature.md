# 10 — Killer Feature: `code-compass diff`, the structural PR review

> This is the one feature that can make Code Compass worth installing. It builds on the direction in
> [06](06-product-direction.md) and the engine in [08](08-analysis-engine-plan.md). Section 8 reports a
> **spike over 121 real commits** of nest and ky (`evidence/scripts/spike-diff.ts`,
> `evidence/raw/spike-diff.jsonl`). The design below was changed by what that spike measured.

## 1. The problem

A pull request is reviewed as a list of changed lines. Its **structural** effect is invisible in that view:
- a new dependency from one area of the code to another;
- a dependency that reverses an existing direction;
- a cycle closed through three files;
- a new edge into a module that a thousand others depend on.

Each one is small, and together they are how architecture erodes. Reviewers would have to reconstruct the
import graph in their heads at two commits to notice.

**Evidence that it happens in well-maintained code [Measured]:** in ky commit `7f0137d` (a single-author,
carefully maintained library), `source/errors/ForceRetryError.ts:2` added `import {isError} from
'../utils/is.js'`. At the parent commit, `source/utils` already imported `source/errors` in eight places
(`body.ts:3`, `timeout.ts:1`, `type-guards.ts:1-6`). The change created a folder-level cycle
`errors ↔ utils`, and nothing in the diff view shows it.

## 2. User and workflow

| | |
|---|---|
| **Primary user** | A reviewer, or a maintainer looking at an outside contribution |
| **Secondary user** | The author, who sees the structural effect before asking for review |
| **Trigger** | Every PR (Action) or every local commit range (CLI) |
| **Where** | A PR comment and check run; the terminal; a linked HTML report for details |

```mermaid
sequenceDiagram
  autonumber
  actor Dev as Author
  participant GH as GitHub PR
  participant A as code-compass Action
  actor Rev as Reviewer
  Dev->>GH: push branch / open PR
  GH->>A: pull_request event (fetch-depth: 0)
  A->>A: diff merge-base(main, head) → findings
  alt no structural change
    A-->>GH: check run ✓ "No structural changes" (no comment, or collapse the old one)
  else structural change
    A-->>GH: upsert one comment + check run (✓ / ✗ by rules)
    Rev->>GH: reads 5-line summary, expands evidence
    Rev->>A: opens HTML report artifact for the graph view
  end
```

## 3. Inputs and outputs

**Inputs:**
- the repository (git), the base ref (default: the merge-base with the default branch) and the head ref;
- an optional `compass.json` (rules, layers, ignore globs, generated globs);
- an optional baseline file.

**Outputs, in priority order.** Each item carries file:line evidence:

| Section | Content | Default severity |
|---|---|---|
| **Rule violations** | Edges that break explicit rules (`compass.json`) or **inferred layering** (a new folder edge whose reverse existed at the merge-base) | Fail when `fail-on` matches |
| **New cycles** | Cycles closed by an added edge: the shortest cycle path. Labelled **new** or **extends an existing cluster of N modules** | `new`: warn (configurable to fail); `extends`: info |
| **New dependencies between areas** | Added edges whose folder pair did not exist at the merge-base | Info |
| **Removed dependencies** | Edges and folder pairs that disappeared (good news is also news) | Info |
| **New external packages** | Imports of packages not imported at the base; flags undeclared ones | Warn if undeclared |
| **Hub edges** | Added edges *into* a module with high **direct** fan-in (top 1% of the repo or ≥ 25) | Info |
| **Likely affected tests** | Test files within 2 import hops of changed modules, after barrel attribution | Info; "likely" until measured (§9) |
| **Unresolved imports** | New imports the engine could not resolve, with the reason | Warn (an accuracy signal, never hidden) |

**Exit codes:** `0` = no failing findings · `1` = failing findings · `2` = tool or configuration error.

## 4. MVP scope (v0.1)

| In | Out (later) |
|---|---|
| JS/TS + Python module edges, barrels attributed | Symbol-level / call edges |
| Merge-base diff; working-tree diff (`--head WORKTREE`) | Arbitrary multi-commit history analysis |
| New cycles with classification; inferred layering; area edges; externals; unresolved | Hotspots, change coupling |
| Terminal, JSON, Markdown; GitHub Action comment and check | HTML report (P2), SARIF (P2), GitLab (P3) |
| `compass.json` forbidden/allowed/layers rules; baseline | Rule DSL beyond globs and layers |
| `init` writes inferred layers as editable rules | Auto-tuning of rules |

**Inferred layering, precisely.** At the merge-base, build the folder graph (directory truncated to depth
*k*: 2 by default, or the package boundary in monorepos). For each added production edge whose folder pair
`A→B` is new, check whether `B→A` exists at the base:
- **Yes:** a *reversal*. It creates a folder cycle, and it is the only inferred finding that is ever
  emphasised.
- **No:** a *new area dependency*, shown as info.

Test files are excluded from layering. They legitimately depend on everything.

## 5. Sample PR comment, rendered from the real ky `7f0137d` result

```markdown
### 🧭 Code Compass: 1 layering reversal · 1 new dependency
**`source/errors` now depends on `source/utils`, but `source/utils` already depends on `source/errors`** (folder cycle)

| | Edge | Evidence |
|---|---|---|
| ⚠️ reversal | `source/errors/ForceRetryError.ts` → `source/utils/is.ts` | [`ForceRetryError.ts:2`](…/blob/7f0137d/source/errors/ForceRetryError.ts#L2) `import {isError} from '../utils/is.js'` |

<details><summary>Existing reverse edges (8)</summary>

`source/utils/body.ts:3` → `errors/ResponseSizeError.ts` · `source/utils/timeout.ts:1` → `errors/TimeoutError.ts` · `source/utils/type-guards.ts:1-6` → `errors/{KyError,HTTPError,NetworkError,…}.ts`
</details>

<details><summary>Likely affected tests (30 of 41)</summary>…</details>

Resolution: 185 resolved · 0 ambiguous · 0 unresolved · 99 files · 215 ms
<sub>Accept: add to `.code-compass/baseline.json` · Rules: `compass.json` · [Full report](…)</sub>
```

Note that "likely affected tests" lists 30 of ky's 41 test files, because every test imports
`source/index.ts`. This is the barrel problem from 08 §4.3, seen in real output. Attribution through the
barrel is required before that section means anything (§8).

## 6. Why existing tools do not already do this

| Tool | What it does | Gap for this job |
|---|---|---|
| dependency-cruiser | JS/TS rules, `--affected`, baselines, `.dot` output | **JS only.** Rules must be written first (executable JS config). No merge-base structural *delta* comment out of the box |
| import-linter | Python layer/forbidden contracts | **Python only.** Contracts must be written first. No delta |
| Nx `enforce-module-boundaries` | Tag-based boundaries | Nx workspaces only; package level |
| Madge | Cycles and graph images | No diff, no rules, resolution issues (03 §2) |
| code-review-graph | PR blast radius over a call/semantic graph via MCP/Action | Impact-oriented, self-reported F1 0.69. No layering, inferred rules or published resolution accuracy |
| CodeScene | Behavioural hotspots and PR risk | Commercial; behavioural rather than structural rules |
| AI review bots | Read the diff text | Do not compute the graph at two commits; not deterministic or reproducible |

The defensible combination is **zero-config + merge-base delta + JS/TS and Python in one graph + published
accuracy**. No single tool above has all four (03 §10). This is a **[Judgement]** to recheck each quarter
(17 R-2).

## 7. Technical requirements

- The engine from 08 (resolved edges, barrel attribution, confidence labels).
- Two snapshots per run; parse cache by blob OID, so the second snapshot is mostly cache hits (07 §3).
- Tarjan SCC plus BFS shortest-cycle path; folder condensation; reverse BFS with a hop limit.
- Action: `pull_request` trigger; `contents: read`, `pull-requests: write`, `checks: write`. Fork PRs get a
  read-only token, so they fall back to job summary output only (documented). There is no
  `pull_request_target` with checkout of untrusted code.
- Runtime budget: under 10 s warm and 60 s cold on 5k files (11). The spike already measured a median of
  1.3 s for two full snapshots of nest (2,389 files, cold, single thread).

## 8. Spike results: 121 real commits **[Measured]**

| Metric | nest (2,389 files, 6,866 edges) | ky (99 files, 185 edges) |
|---|---|---|
| Commits analysed (most recent non-merge commits touching TS/JS) | 61 | 60 |
| Commits with any production edge added or removed | 8 (13%) | 8 (13%) |
| **Quiet rate** (nothing to comment) | **87%** | **87%** |
| New cycles (not part of an existing cluster) | 0 | 0 |
| Cycles extending an existing cluster | 1 (cluster of 59 modules in the spike; 53 in the shipped engine, which attributes barrel imports) | 0 |
| Layering reversals | 0 | **1 (verified real, §1)** |
| Unresolved imports introduced | 0 | 0 |
| Time for both snapshots, median / max | 1,336 / 2,039 ms | 196 / 303 ms |
| Affected tests: transitive, median | **371** | 30 |
| Affected tests: within 2 hops, median / max | 5 / 523 | 28 / 44 |

**Design changes this forced:**
1. **Transitive "affected" is useless in hub-heavy code.** With a median of 371 tests in nest, it
   contradicts the "quiet" principle. The comment uses ≤ 2 hops, and the transitive count is
   report-only.
2. **A fan-in warning on every touched module would fire on most commits.** In the first run, 55 of 60 nest
   commits touched a module with more than 100 transitive dependents. Fan-in is now reported only for
   **added edges into** high *direct* fan-in modules.
3. **Cycles must be classified.** nest has 20 cycle clusters, the largest of 53 modules in the shipped engine (59–66 in the spike, before barrel attribution). Calling a
   cluster extension a "new cycle" would be alarming and wrong.
4. **Tests are excluded from layering, and folders are the file's directory.** The first run produced 15
   noisy "layering" hits on ky from new test files.
5. **Barrel attribution is a prerequisite for affected tests**, as the ky numbers show.

**Limits of this spike:**
- It covers one TS monorepo and one small library, with no Python repo.
- Commits are not PRs. A PR usually bundles several commits, so a per-PR quiet rate will be lower.
- Usefulness has not yet been rated by anyone other than the author.

§9 addresses each.

## 9. Validation plan before and after v0.1

| Step | What | Pass criterion |
|---|---|---|
| V1 | Rerun the spike on **merged PRs** (merge-base → merge commit) for 5 repos: nest, ky, a Python app (Django/FastAPI), a Python library, a mixed JS+Python repo; 20 PRs each | Quiet rate ≥ 70%; zero false "new cycle" findings; zero false reversals |
| V2 | Two raters label each non-quiet comment as useful / noise / wrong (Claude on all; you on a random 30, 18 §4 E4) | ≥ 60% useful, ≤ 10% wrong |
| V3 | Affected-tests accuracy: for PRs with CI test failures, check whether the failing tests were in the "likely affected" set | Recall ≥ 0.9 at 2 hops on JS/TS; report the Python number honestly |
| V4 | Retrospective replay on 1,000 merged PRs from 20 public repos (18 §4 E2): did the team itself later undo or discuss what `diff` would have flagged? | ≥ 20% of decision findings later fixed or discussed |
| V5 | Dogfood on Code Compass's own repo from the first commit of the new engine | Comment appears on every structural PR; no flakiness |

## 10. Success metrics (product)

| Metric | Target at 90 days after v0.1 |
|---|---|
| Repos with the Action installed (public, searchable `uses: code-compass/action`) | 100 |
| Retention: repos still running the Action 30 days after install | ≥ 60% |
| Comment noise: user-reported false positives per 100 comments | ≤ 5 |
| Median Action runtime | ≤ 20 s |
| Issues from users asking for a language or framework | ≥ 10 (pull signal) |

## 11. Demo scenario (60 seconds)

1. `npx code-compass diff` in a clean clone of a sample mixed repo (JS frontend + FastAPI backend): "No
   structural changes" in under 1 s.
2. Add one import from `api/routes` to `db/session` that bypasses `services/` (Python), then rerun. One
   reversal with file:line, and exit code 1.
3. Open the PR. The Action comment appears with the same finding plus "likely affected tests: 3".
4. `code-compass diff --format html` opens the Diff view (19) with the new edge highlighted in red.
