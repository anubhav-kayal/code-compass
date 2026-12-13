# 16 — Backlog

> **Format:** `ID · title`, then **P** (priority, 09) · **Phase** (15) · **Effort** (S/M/L/XL) · **Deps**,
> then a description and acceptance criteria (**AC**). Tickets are written to be copied into GitHub issues
> as they are. "Fixture" means the corpus in 13 §3.

## Phase 0: Reset

**CC-001 · Add LICENSE (MIT)**: P0 · Ph0 · S · —
Add `LICENSE` at the root and the `license` field in every `package.json`.
AC: GitHub detects the licence; `npm pack` includes it.

**CC-002 · Rewrite README to match reality and the new direction**: P0 · Ph0 · S · —
Remove the claims about Atlas Vector Search, BM25, Zustand, SSE, FileTree and the missing node types
(01 §3). State the pivot and link the `v0-rag` tag.
AC: every feature sentence in the README maps to code or to a roadmap item marked "planned".

**CC-003 · Tag `v0-rag` and publish a release note**: P0 · Ph0 · S · CC-002
AC: the tag exists; the release note explains how to run v0 and that it is unmaintained.

**CC-004 · Remove v0 code from main**: P0 · Ph0 · S · CC-003
Delete `server/`, `client/` and `docker-compose.yml`, and the root scripts that reference them. Move theme
tokens and `CompassMark.tsx` to `packages/viewer/legacy-brand/` (19).
AC: `git grep -i neo4j` returns only docs; the CI skeleton passes.

**CC-005 · Repository hygiene**: P0 · Ph0 · S · —
`.gitignore`: `._*`, `.DS_Store`, `.code-compass/`, `node_modules/`. Add `.gitattributes` (LF). Document
`dot_clean` for exFAT checkouts.
AC: `git status` is clean on a fresh clone on exFAT after running `dot_clean`.

**CC-006 · Community files**: P0 · Ph0 · S · —
SECURITY.md (private reporting), CONTRIBUTING.md, CODE_OF_CONDUCT.md, issue templates (bug, false
positive, feature, language request), PR template, labels.
AC: the GitHub community profile shows 100%.

**CC-007 · v0 safety patch**: **Dropped** (17 D-2: no users). Kept for the record · was P0 · Ph0 · S
Bind to 127.0.0.1; remove `VITE_API_KEY`; `GIT_TERMINAL_PROMPT=0` with `credential.helper=` for clones;
bind DB ports to localhost (05 §5).
AC: the four regression tests in 13 §8 pass.

**CC-008 · Demand evidence programme (no interviews)**: P0 · Ph0–1 · M · —
Run E1–E3 from 18 §4 (review-comment mining, retrospective replay on 20 repos, language sample). E4 and E5
continue in Phase 2. The replay uses the existing spike (`evidence/scripts/spike-diff.ts`).
AC: `evidence/demand.md` with raw data in `evidence/raw/`; later-fixed rate and comments per 100 PRs per
repo; the day-30 gate in 18 §3 is applied and the outcome recorded in 17.

## Phase 1: Engine foundations

**CC-010 · Workspace skeleton and CI**: P1 · Ph1 · S · CC-004
npm workspaces (`core`, `lang-js`, `lang-python`, `cli`, `action`, `viewer`); TS strict; ESLint flat;
Prettier; Vitest; Changesets; CI on Linux/macOS/Windows × Node 22/24.
AC: `npm ci && npm test` passes on all matrix legs in under 5 min.

**CC-011 · Snapshot source and file filters**: P1 · Ph1 · M · CC-010
`WorkingTree` and `GitRef` snapshots (`git ls-tree -r -z`, `git cat-file --batch`); filters for
gitignore, binary (NUL), size cap, generated globs and `._*`; symlinks inside the repo only.
AC: synthetic robustness cases (13 §2) pass; no file outside the repo root is read (test with symlinks).

**CC-012 · Fixture corpus and accuracy harness**: P1 · Ph1 · M · CC-010
Promote `evidence/scripts/parser-accuracy.ts` and the truth scripts. `fixtures/corpus.json` with URL+SHA;
a clone cache; `npm run accuracy` prints a precision/recall table per fixture and edge kind, as JSON and
markdown.
AC: running on the v0 parser reproduces the numbers in 01 §4.2 (±0.01).

**CC-013 · IR types and JSON schema v0**: P1 · Ph1 · S · CC-010
TypeScript types for 08 §3 plus a generated JSON Schema with `schemaVersion`.
AC: the schema validates CLI output in tests.

**CC-014 · `lang-js` extractor (oxc)**: P1 · Ph1 · M · CC-013
Module record, plus a conditional AST walk for `require` and `import()` (11 O2); type-only flags; spans
with line/column through a line index (11 O3); parse errors as facts.
AC: synthetic JS/TS syntax cases pass; nest extract ≤ 200 ms single-thread.

**CC-015 · `lang-js` resolver**: P1 · Ph1 · M · CC-014
`oxc-resolver` with per-tsconfig resolvers, `extensionAlias`, conditions, workspaces map; never into
`node_modules`; external package normalisation.
AC: edge P ≥ 0.99 / R ≥ 0.98 on ky, express, nest, the Vite alias app and the pnpm workspace fixture.

**CC-016 · Barrel attribution (JS)**: P1 · Ph1 · M · CC-015
Trace named and `export *` re-exports to the declaring module; keep the raw barrel edge flagged; cycle
guard; depth cap.
AC: the synthetic barrel suite passes 100%; on nest, the share of edges ending at `index.ts` drops, and
the remaining ones are namespace or side-effect imports.

**CC-017 · Graph core and analyses v0**: P1 · Ph1 · M · CC-013
Adjacency with interned IDs; Tarjan SCC (iterative); shortest cycle path; folder condensation at depth
*k*; hop-limited reverse BFS.
AC: unit tests on generated graphs; 180k-edge graph SCC in ≤ 200 ms.

**CC-018 · Fact cache (SQLite)**: P1 · Ph1 · M · CC-014
`node:sqlite` store keyed by `(oid, plugin, version)`; LRU size cap; corruption triggers a rebuild; a
`--no-cache` flag.
AC: the cache-transparency property test passes; a warm `check` on nest is ≥ 5× faster than cold.

**CC-019 · Worker pool**: P1 · Ph1 · S · CC-014
`worker_threads` pool for read + extract; resolution stays on the main thread.
AC: VS Code cold extract ≤ 40% of single-thread time on an 8-core runner.

**CC-020 · `check` command (JSON + terminal)**: P1 · Ph1 · M · CC-015, CC-017
Single snapshot: summary, cycles, unresolved list, inferred layers. Exit codes from 12 §2.
AC: golden snapshots on fixtures; determinism test (shuffled input gives identical output).

**CC-021 · `explain` command**: P1 · Ph1 · S · CC-015
For a file or edge: specifier, tsconfig used, alias or path applied, candidates tried, barrel chain.
AC: explains every edge kind in the synthetic suite.

**CC-022 · Performance smoke benchmark in CI**: P1 · Ph1 · S · CC-020
Promote `bench-engine.ts`; record timings as a JSON artefact; >15% regression on nest fails.
AC: the benchmark job runs on every PR in ≤ 3 min.

## Phase 1b: Engine hardening (added 2026-12-13)

Findings from a full re-read of `packages/core` and `packages/lang-js`. Each ticket starts with a failing test.

**CC-100 · Snapshots outside the repository**: P0 · Ph1b · S · —
Detached worktrees move from `.git/code-compass/snapshots/` to the user cache directory (keyed by a hash of
the repo path). Today oxc-resolver's tsconfig discovery walks up from a base snapshot into the working tree,
so a base commit without `tsconfig.json` is resolved with the head's config.
AC: commit A without `paths`, commit B adding them → `diff` reports the alias edges as added.

**CC-101 · No hooks or LFS during snapshots**: P0 · Ph1b · S · —
`worktree add` and `checkout` run with an empty hooks path and `GIT_LFS_SKIP_SMUDGE=1`.
AC: a `post-checkout` hook that writes a marker file is never run by `diff`.

**CC-102 · Unknown bare specifiers are unresolved, not packages**: P0 · Ph1b · S · —
A bare specifier is external only when it is a Node builtin or declared in a reachable `package.json`;
otherwise it is unresolved ("unknown package or alias"). `jsconfig.json` paths are honoured.
AC: `@/x` aliased only in a bundler config gives no "new package" finding; `jsconfig.json` aliases resolve.

**CC-103 · Robust workspace discovery**: P1 · Ph1b · S · —
Missing glob folders are skipped, `**` and nested globs work, only the `packages:` key of
`pnpm-workspace.yaml` is read.
AC: a pattern naming a missing folder no longer crashes the run (exit 3 today).

**CC-104 · Rename-aware diff**: P0 · Ph1b · M · —
Renames from `git diff -M` map base paths onto head paths before edges, layering and unresolved imports are
compared; moves get their own section.
AC: moving a file with 5 importers yields no added/removed edges, no area edges and one "moved" entry.

**CC-105 · Workspace `exports` maps**: P1 · Ph1b · M · CC-103
Workspace subpaths resolve through `exports` (with `dist/` mapped back to sources via tsconfig
`outDir`/`rootDir`); a package without a source entry falls back to the general resolver.
AC: `@scope/pkg/feature` mapped by `exports` resolves to the source file.

**CC-106 · Runtime file beside a `.d.ts`**: P1 · Ph1b · S · —
When resolution lands on `foo.d.ts` and an analysed `foo.js` (or `.mjs`/`.cjs`) sits beside it, the edge goes
to the runtime file.
AC: a CJS package with hand-written typings keeps its runtime edges.

**CC-107 · Case mismatch and query suffixes**: P1 · Ph1b · S · —
`./Foo` that only matches `foo.ts` on a case-insensitive disk is reported as unresolved ("case mismatch,
breaks on Linux"); `?raw`/`?url` suffixes are stripped; a failed `#subpath` import is unresolved, not external.
AC: tests for each case (the case test runs only on case-insensitive filesystems).

**CC-108 · TS `import x = require()` and unresolvable dynamic imports**: P2 · Ph1b · S · —
AC: `import fs = require("./fs")` produces an edge; template-literal `import()` calls are counted in stats.

**CC-109 · Adjacency built once per diff**: P2 · Ph1b · S · —
AC: cycle search no longer rebuilds the adjacency for every added edge; nest diff time unchanged or lower.

**CC-110 · Test-only packages**: P2 · Ph1b · S · —
AC: a package first imported only from test files is listed as test-only, not as a new production package.

**CC-111 · Per-name type flags**: P2 · Ph1b · S · —
AC: `import { type A, b } from "./barrel"` gives a type-only edge to A's module and a runtime edge to b's.

**CC-112 · Wider fixture corpus**: P0 · Ph1b · M · CC-012
Pinned SHAs: a Vite + React app with `@/` aliases, a pnpm monorepo with `exports` maps, a Next.js app, a CJS
library with sibling `.d.ts` files, and VS Code (scale).
AC: all are in `scripts/fixtures.json` and the accuracy run.

**CC-113 · Runtime oracle**: P1 · Ph1b · M · CC-112
A second oracle for runtime resolution beside the TypeScript resolver; disagreements triaged by hand.
AC: triage table in `evidence/engine-verification-2026-12.md`; P and R ≥ 0.995 after triage.

**CC-114 · Robustness and determinism suites**: P0 · Ph1b · M · —
BOM, CRLF, syntax errors, oversized and binary files, symlinks, submodules, LFS pointers, Unicode and spaced
paths, empty repo, detached HEAD, shallow clone; two runs give byte-identical JSON.
AC: no crash, a clear message for every case.

**CC-115 · Labelled PR slice and performance on VS Code**: P1 · Ph1b · M · CC-112
20 merged PRs labelled finding by finding; cold and warm `check`/`diff` on VS Code with peak memory.
AC: finding precision ≥ 0.9; numbers in the verification report against 11 §4.

## Phase 2: Structural diff MVP

**CC-030 · `lang-python` extractor (tree-sitter WASM)**: P1 · Ph2 · M · CC-013
Imports (all forms in 13 §2), `TYPE_CHECKING`, `try/except ImportError`, literal `importlib` calls,
`__all__`, top-level declarations; docstrings never produce facts.
AC: Python syntax cases pass; flask extract ≤ 100 ms.

**CC-031 · Python import roots and module index**: P1 · Ph2 · M · CC-030
Detect roots from layout and from `pyproject.toml`, `setup.cfg` and pytest config (08 §4.2 steps 1–2).
AC: correct roots on flask (src), a Django project, a FastAPI app, a namespace-package fixture and the
mixed repo.

**CC-032 · Python resolver**: P1 · Ph2 · L · CC-031
Relative levels, submodule-vs-attribute rule, `ambiguous` handling, PEP 503 external names, the stdlib
list.
AC: edge P ≥ 0.97 / R ≥ 0.95 vs both oracles on all Python fixtures; every disagreement triaged into the
synthetic suite.

**CC-033 · Python barrel attribution (`__init__` re-exports)**: P1 · Ph2 · M · CC-032
AC: synthetic `__init__`/`__all__` cases pass 100%.

**CC-034 · Second oracle for Python**: P1 · Ph2 · S · CC-012
Evaluate grimp (MIT, v3.20 on PyPI) as an independent oracle; document where it differs by design.
AC: the harness reports agreement with both oracles.

**CC-035 · Diff engine**: P1 · Ph2 · M · CC-017, CC-018
Merge-base detection (clear error on shallow clones); two snapshots sharing the cache; edge delta
(production vs test); rename invariance.
AC: diff property tests (13 §5) pass; nest diff warm ≤ 1.5 s.

**CC-036 · Cycle classification**: P1 · Ph2 · S · CC-035
Classify cycles closed by added edges as `new` or `extends-existing` (cluster size), deduplicated by node
set (10 §8).
AC: nest `7a81aed` gives `extends-existing (53)` (59 in the spike, before barrel attribution); synthetic new-cycle cases give `new`.

**CC-037 · Inferred layering and reversals**: P1 · Ph2 · M · CC-035
Folder graph at the merge-base (directory depth *k*, or the package boundary); reversal vs new-area edge;
tests excluded.
AC: ky `7f0137d` gives exactly 1 reversal; 0 reversals on the other 120 spike commits.

**CC-038 · External package delta**: P1 · Ph2 · S · CC-035
New or removed external imports; "undeclared" check against manifests (package.json, pyproject,
requirements).
AC: synthetic cases for npm scopes, subpaths and PEP 503 names.

**CC-039 · Hub edges (direct fan-in)**: P2 · Ph2 · S · CC-035
Report added edges into modules in the top 1% or ≥ 25 direct dependents.
AC: on the nest spike set, at most 1 in 5 commits flags a hub edge.

**CC-040 · Likely affected tests (2 hops, after barrel attribution)**: P2 · Ph2 · M · CC-016, CC-033
AC: ky median drops below 28 of 41 tests (barrel effect removed); report the recall method from 10 §9 V3.

**CC-041 · `compass.json` rules and JSON Schema**: P1 · Ph2 · M · CC-020
Layers, forbidden/allowed globs, `failOn`, include/exclude/generated; read from the base ref in CI; "did
you mean" on unknown keys.
AC: schema published; a malicious config test (13 §7) is rejected.

**CC-042 · Baseline file**: P1 · Ph2 · S · CC-041
`init` and `--update-baseline` write accepted violations; matching is stable across line moves (keyed by
edge, not line).
AC: a legacy repo with 50 violations gets a green check after `init`; a new violation fails.

**CC-043 · `init` command**: P1 · Ph2 · S · CC-037, CC-042
AC: writes `compass.json` (inferred layers) plus the baseline; idempotent; `--force` required to
overwrite.

**CC-044 · `diff` command and Markdown renderer**: P1 · Ph2 · M · CC-036…CC-040
Sections in the order of 10 §3; collapsible details; permalinks; truncation under 60k chars with a link
to the report.
AC: golden snapshots for clean, reversal, new cycle and large-PR cases.

**CC-045 · `doctor` command**: P1 · Ph2 · S · CC-020
Checks: git version, shallow clone, cache health, Node version, unresolved hot spots by directory.
AC: each check has a remediation message and an error code.

**CC-046 · GitHub Action**: P1 · Ph2 · M · CC-044
Comment upsert with a hidden marker; collapse when resolved; check run plus annotations; `actions/cache`;
fork PR fallback to the job summary; minimal permissions.
AC: the sandbox repo scenarios (13 §6) pass nightly; re-runs do not duplicate comments.

**CC-047 · Labelled PR set**: P1 · Ph2 · M · CC-035
100 merged PRs across 5 repos, two raters (13 §4).
AC: dataset committed; precision and quiet rate computed in CI.

**CC-048 · Dogfooding**: P1 · Ph2 · S · CC-046
AC: the Code Compass repo runs its own Action on every PR.

**CC-049 · Open alpha programme**: P1 · Ph2 · M · CC-046, CC-008
Your repos plus public repos that opt in; every comment asks for a 👍/👎 reaction, read through the API
(18 §4 E6); weekly triage.
AC: ≥ 60% useful, ≤ 10% wrong; every "wrong" finding becomes a fixture.

**CC-050 · Error codes and messages**: P1 · Ph2 · S · CC-020
`CC1xxx` usage/config, `CC2xxx` environment, `CC3xxx` internal; docs page per code.
AC: no error message lacks a code or a next step.

**CC-051 · Windows path handling**: P1 · Ph2 · S · CC-011
AC: CI on Windows passes the synthetic suite; output paths always use `/`.

**CC-052 · Mixed-repo fixture**: P1 · Ph2 · S · CC-012
A pinned public repo with a JS/TS frontend and a Python backend, plus a synthetic mixed repo.
AC: used in the accuracy and diff suites.

**CC-120 · Fact cache and incremental head graph**: P1 · Ph2 · L · CC-011
A `GraphSession` keeps the base graph per merge-base commit (fact cache keyed by blob OID) and updates the
head graph from changed files: re-extract them, re-resolve their imports and the importers of changed paths.
AC: updating 1 file on nest ≤ 300 ms warm; results equal a cold rebuild (property test on random edits).

**CC-121 · LSP server (`packages/server`)**: P1 · Ph2 · M · CC-120
`vscode-languageserver` over stdio; publishes diagnostics; custom requests `compass/diff`,
`compass/importers`, `compass/explain`. Editor-neutral, so Neovim, Zed and JetBrains can reuse it.
AC: protocol tests without VS Code; server memory ≤ 300 MB on nest.

**CC-122 · VS Code client (`packages/vscode`)**: P1 · Ph2 · M · CC-121
Thin `vscode-languageclient` client bundled with esbuild; runs only in trusted workspaces; no virtual
workspaces.
AC: `@vscode/test-cli` integration tests pass on Linux, macOS and Windows.

**CC-123 · Status bar**: P1 · Ph2 · S · CC-122 · *AC:* shows the structural summary against the merge-base with the default branch; clicking opens the tree; "No structural changes" when quiet.
**CC-124 · Problems diagnostics on import lines**: P1 · Ph2 · M · CC-122 · *AC:* reversals and new cycles are warnings, unresolved imports info; related information links to base evidence; quick fixes "Show why" and "Add to baseline".
**CC-125 · "Structural changes" tree view**: P1 · Ph2 · S · CC-122 · *AC:* the same sections and order as the PR comment; every entry opens its `file:line`.
**CC-126 · Import hover, commands and settings**: P1 · Ph2 · M · CC-122 · *AC:* hover shows target, barrel `via` chain and fan-in; commands: compare with ref, check cycles, show importers, copy PR comment; settings: base ref, depth, severities (overridden by `compass.json`).
**CC-127 · Platform VSIX packaging and publishing**: P1 · Ph3 · M · CC-122 · *AC:* `vsce package --target` for darwin-x64/arm64, linux-x64/arm64, win32-x64/arm64, alpine-x64, each with the matching oxc native binaries; published to the Marketplace and Open VSX from CI.
**CC-128 · Extension docs and settings reference**: P1 · Ph3 · S · CC-126 · *AC:* README with screenshots in light and dark editor themes; settings reference generated from `package.json` contributions.
**CC-129 · Viewer in a VS Code webview**: P2 · Ph4 · M · CC-080 · *AC:* the shared viewer bundle runs in a webview with a strict CSP, `--vscode-*` theme variables and Codicons; axe 0 serious issues.

## Phase 3: Public beta

**CC-060 · Docs site**: P1 · Ph3 · M · CC-044 · *AC:* the sections in 12 §6 are published; the config reference is generated from the schema.
**CC-061 · README accuracy table from CI**: P1 · Ph3 · S · CC-012 · *AC:* the table updates on each release with date and SHA.
**CC-062 · HTML report**: P2 · Ph3 · L · CC-044 · *AC:* single file, offline, Diff + Map + DSM views (19); ≤ 5 MB for 20k files; axe 0 serious issues.
**CC-063 · SARIF output**: P2 · Ph3 · S · CC-044 · *AC:* annotations appear in GitHub code scanning on the sandbox repo.
**CC-064 · Release pipeline**: P1 · Ph3 · S · CC-010 · *AC:* Changesets → npm publish with provenance; Action release with immutable tags.
**CC-065 · Launch post with reproducible method**: P1 · Ph3 · M · CC-061 · *AC:* scripts and fixtures linked; comparison reviewed for fairness (14 §2).
**CC-066 · Comparison page**: P1 · Ph3 · S · — · *AC:* factual, sourced, maintainers invited to correct.
**CC-067 · Name reservation**: P0 · Ph3 · S · — · *AC:* npm `code-compass` and `@code-compass`, PyPI and the GitHub org reserved.
**CC-068 · Monorepo depth defaults**: P1 · Ph3 · S · CC-037 · *AC:* package boundaries (workspaces, pyproject) are used as folders when present.
**CC-069 · Telemetry-free usage feedback**: P2 · Ph3 · S · CC-046 · *AC:* an opt-in 👍/👎 link in the comment goes to a GitHub Discussion, with no tracking.
**CC-070 · Security review of the Action**: P1 · Ph3 · S · CC-046 · *AC:* no `pull_request_target` checkout; permissions minimal; reviewed by a second person.

## Phase 4: Viewer and breadth (epics)

| ID | Epic | P | Effort | AC (summary) |
|---|---|---|---|---|
| CC-080 | `serve` viewer shell: routing, ⌘K palette, themes, data loading from JSON (19 §3) | P2 | M | Deep links for every view; keyboard-only navigation works |
| CC-081 | Map view: collapsible folders, cycle badges, fan-in heat (React Flow + layout) | P2 | L | 20k-file repo interactive ≤ 1.5 s; no layout of more than 300 visible nodes |
| CC-082 | Diff view: base/head overlay, change list, evidence panel | P2 | M | Matches CLI findings 1:1 (shared JSON) |
| CC-083 | Impact view: layered dependents with hop slider | P2 | M | Matches `impact` output |
| CC-084 | DSM view (canvas), partitioned by folder, cycle blocks highlighted | P2 | L | 2k × 2k modules render ≤ 1 s |
| CC-085 | Rules view: inferred layers, violations, edit → `compass.json` | P3 | M | Round-trips the config without reformatting unknown fields |
| CC-086 | Large-graph fallback (Sigma.js WebGL) above ~5k visible nodes | P3 | M | 50k-node overview pans at 60 fps on a mid laptop **[target]** |
| CC-087 | `impact` CLI command | P2 | S | Hop-limited; JSON and terminal output |
| CC-088 | `hotspots` (churn × fan-in × size) | P3 | S | Completes in ≤ 10 s on nest with 1 year of history |
| CC-089 | `mcp` read-only server | P3 | S | Contract tests; repo-root jail |
| CC-090 | Go plugin via `go list -json` | P3 | M | Edges equal `go list` on cobra and a multi-module repo |
| CC-091 | Framework entry detectors (Next.js, FastAPI, Django, Nest) | P3 | M each | `isEntry` set on synthetic apps |
| CC-092 | GitLab output and CI recipe | P3 | S | Code Quality report shows in a GitLab MR |
| CC-093 | pre-commit hook | P3 | S | `check --staged` ≤ 2 s on nest warm |
| CC-094 | PyPI shim | P3 | S | `uvx code-compass diff` works with Node present |
| CC-095 | Standalone binaries plus a Homebrew tap | P3 | M | macOS/Linux/Windows binaries smoke-tested |
| CC-096 | Incremental resolution (11 O8) | P4 | L | Warm diff on 50k files ≤ 2 s |
| CC-097 | Co-change coupling (git history) | P4 | M | Behind a flag; precision evaluated on the labelled set |
| CC-098 | Inferred symbol edges in the viewer | P4 | L | Precision ≥ 0.9 on a labelled sample before enabling |
| CC-099 | Plugin API v1 freeze plus docs | P2 | S | External plugin example passes the accuracy gate |
