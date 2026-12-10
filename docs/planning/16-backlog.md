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

**CC-007 · v0 safety patch (conditional)**: P0 · Ph0 · S · only if any v0 instance stays running
Bind to 127.0.0.1; remove `VITE_API_KEY`; `GIT_TERMINAL_PROMPT=0` with `credential.helper=` for clones;
bind DB ports to localhost (05 §5).
AC: the four regression tests in 13 §8 pass.

**CC-008 · Interview programme**: P0 · Ph0 · S · —
Recruit 10–15 developers on mixed JS/TS + Python or Python-heavy repos. Use the guide in 18 §4.
AC: ≥ 10 interviews written up; synthesis feeds decision 17 D-1.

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
