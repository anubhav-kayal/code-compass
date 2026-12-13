# Engine verification, December 2026

> Branch `feat/engine-hardening`, 2026-12-13. Question: is the JS/TS engine on `feat/core-engine` excellent, or
> does it only agree with the TypeScript resolver on three repos? Method: a full re-read of `packages/core`
> and `packages/lang-js`, then tests on repos chosen to break it. Raw data is in `raw/accuracy-*.json` and
> `raw/replay-*.jsonl`; the scripts are `scripts/accuracy.ts` and `scripts/replay.ts`.

## 1. Summary

- **Accuracy.** Recall is 1.000 on 7 fixtures against both oracles. Precision after audited oracle
  exclusions is 1.000 on 6 fixtures and 0.997 on bulletproof-react.
- **Fixes.** The review and the runs found 17 defects. All are fixed test-first, except one that is accepted
  and explained in §5.
- **Robustness.** 14 hostile-repo cases (BOM, CRLF, syntax errors, symlinks, submodules, LFS, Unicode paths,
  empty and shallow repos) produce no crash. Two runs give byte-identical JSON.
- **Scale.** On VS Code (16,936 modules, 187k edges), `check` takes 11.3 s at 790 MB peak, and a cold
  `diff` takes 16.9 s. The `diff` peaks at 1.34 GB, above the 1 GB target (§6).
- **Findings on real commits.** Every finding on the 30 replayed commits was correct. 20 of the 30 were
  quiet. The one source of noise is hub edges from Storybook files (§7).
- **Tests.** The suite grew from 85 to 156 tests.
- **Independent review.** A fresh reviewer found five Major issues, then two more after the first round of fixes. All of them were reproduced and fixed. The final pass found one Major issue left (§9).

## 2. Defects found and fixed

| # | Defect | Found by | Fix (commit) |
|---|---|---|---|
| E1 | Snapshot worktrees sat inside the repo. Config discovery that walks up parent directories could read the working tree's `tsconfig.json` | Code review | Snapshots moved to the user cache (`4bf6f35`). Latent: no diff output changed in our test, because aliases resolved through the leaked config land outside the snapshot |
| E2 | Snapshots ran the repo's `post-checkout` hooks and LFS smudging | Code review | Empty hooks path, `GIT_LFS_SKIP_SMUDGE` (`4bf6f35`) |
| F1 | Repos with LFS-tracked files crashed `diff` (exit 3) when git-lfs is missing | VS Code run | LFS filters disabled for snapshots (`51484a7`) |
| E3 | A bundler-only alias such as `@/x` became an external package, causing false "new package" findings | Code review | Bare specifiers count as external only if declared in a manifest. Results no longer depend on whether `node_modules` exists (`6b066e8`) |
| F2 | After E3, ambient modules (`declare module 'vscode'`) and `@types/*` packages were reported unknown: 746 false unresolved imports in VS Code | VS Code run | Ambient declarations and `@types` count as known (`51484a7`) |
| E5 | A workspace glob naming a missing folder crashed the run. Nested globs failed. The pnpm YAML parse read every list in the file | Code review | Globs matched against the file list; YAML reads only `packages:` (`6b066e8`) |
| E6 | Workspace subpaths ignored `exports` maps | Code review | `exports` resolved, with `dist/` mapped back to `src/` (`77b3307`) |
| F3 | A workspace package named `gulp` shadowed the npm `gulp` | VS Code run | A declared non-workspace dependency wins when the workspace has no source entry (`51484a7`) |
| F4 | A package importing its own name (axios) was external | Accuracy run | Self-reference through `exports` (`51484a7`) |
| E7 | `foo.d.ts` beat `foo.js`, so runtime edges were lost in JS packages with typings | Code review | The runtime sibling wins (`77b3307`) |
| E8 | `./Foo` matching only `foo.ts` passed on macOS without a warning | Code review | Reported as unresolved with "case mismatch" (`77b3307`) |
| E9 | No `import x = require()`; `?raw` suffixes were noise; failed `#imports` became external; computed `import()` calls were dropped silently | Code review | All handled; computed imports are counted in `stats.computed` (`77b3307`, `32e7f4b`) |
| E4 | Moving a file reported all its edges as removed and added | Code review | Rename-aware diff with a "moved" section; layering is still checked for moves (`a611512`) |
| E10 | Cycle search rebuilt the adjacency list for every added edge | Code review | Built once per diff (`4bf6f35`) |
| F5 | Resolution was cached per file | VS Code profile | Cached per directory (`51484a7`) |
| E11 | Packages first imported by tests counted as new production packages | Code review | Labelled test-only; `--fail-on new-package` ignores them (`32e7f4b`) |
| E12 | `import { type A, b }` from a barrel made A's module a runtime edge | Code review | Type flags kept per name (`32e7f4b`) |

## 3. Accuracy

**Oracles.**
- *TypeScript:* `ts.resolveModuleName`, using the nearest `tsconfig.json` or `jsconfig.json` for each file.
- *esbuild (runtime):* esbuild's resolver, called through a plugin that records each resolution and marks the
  import external.

The engine's raw edges (barrel attribution off) are compared with both.

| Fixture | Modules | Edges | TS raw P/R | TS comparable P/R | esbuild raw P/R | esbuild comparable P/R |
|---|---|---|---|---|---|---|
| ky | 99 | 185 | 1.000 / 1.000 | 1.000 / 1.000 | 0.762 / 1.000 | 1.000 / 1.000 |
| express | 142 | 154 | 1.000 / 1.000 | 1.000 / 1.000 | 1.000 / 1.000 | 1.000 / 1.000 |
| nest | 2,389 | 6,866 | 0.864 / 1.000 | 1.000 / 1.000 | 0.677 / 1.000 | 1.000 / 1.000 |
| bulletproof-react (Vite + 2 Next apps, `@/` aliases) | 440 | 984 | 0.997 / 1.000 | 0.997 / 1.000 | 0.921 / 1.000 | 0.997 / 1.000 |
| trpc (pnpm, `exports` maps) | 1,327 | 3,420 | 0.887 / 1.000 | 1.000 / 1.000 | 0.711 / 0.998 | 1.000 / 1.000 |
| commerce (Next.js) | 66 | 120 | 1.000 / 1.000 | 1.000 / 1.000 | 0.858 / 1.000 | 1.000 / 1.000 |
| axios (JS with `index.d.ts`) | 288 | 408 | 0.865 / 1.000 | 1.000 / 1.000 | 1.000 / 1.000 | 1.000 / 1.000 |

**What "comparable" excludes.** Each excluded edge is listed in the JSON, so the exclusions can be audited.
- *Workspace and self-reference imports:* nest 937, trpc 385, axios 6. Neither oracle has `node_modules`
  links for them.
- *TypeScript choosing a declaration file over its runtime sibling:* axios 49.
- *Imports esbuild erases* (type-only, or used only as types): nest 1,131, trpc 436, bulletproof-react 75,
  ky 44, commerce 17.
- *trpc's `scripts/entrypoints.js` next to `.ts`:* 5 each way. TypeScript and the engine pick `.ts`;
  esbuild picks `.js`.

**What raw recall shows.** Recall is 1.000 against the TypeScript oracle on every fixture, so the engine never
misses an edge that TypeScript finds.

**The gate.** The accuracy run fails (exit 1) when TS-comparable P or R falls below 0.995, when
esbuild-comparable R falls below 0.995, or when an acceptance case fails. The ky `7f0137d` reversal and the
nest `7a81aed` extends-existing case still pass.

## 4. Robustness and determinism

All 14 cases in `packages/lang-js/test/robustness.test.ts` pass on real temporary repositories:
- **File content:** a BOM, CRLF line endings, a syntax error (oxc recovers, so other files are still
  analysed), a file over 2 MB, and a binary `.js` file.
- **Links and git objects:** symlinks inside and outside the repo (never followed), a submodule and a bare
  gitlink, and an LFS pointer.
- **Paths:** Unicode and spaces.
- **Repository states:** an empty repo (exit 2, never 3), a detached HEAD, and a shallow clone (the hint
  names `fetch-depth: 0`).
- **Determinism:** byte-identical JSON across runs and across fresh and reused snapshot slots.

## 5. Accepted difference

A `.cjs` file that calls `require('./x/index')`, where only `index.cjs` exists, gets an edge (3 edges in
bulletproof-react). Node's `require` would not find this file. Bundlers would, and the engine follows bundler
resolution for every import kind. This is kept. It will be revisited if real reports show it.

## 6. Scale (VS Code `b282b1a`, this machine, repo on an exFAT SSD)

| Run | Time | Peak RSS | Target (11 §4, v0.1 / v1.0) |
|---|---|---|---|
| `check`, cold | 11.3 s | 790 MB | RSS ≤ 1 GB ✓ |
| `diff`, cold (new snapshot worktree) | 16.9 s | 1.34 GB | ≤ 60 s / ≤ 25 s ✓ · RSS ≤ 1 GB ✗ |
| `diff`, warm slots | 15.7 s | 1.30 GB | ≤ 10 s (warm cache) ✗ until the fact cache lands |

- **Reading time.** Reading 16,450 `.ts` files takes 3.8 s of the `check` time on this disk. Of the
  rest, parsing takes about 1.5 s and native resolution about 1.7 s.
- **Open item 1.** `diff` holds two full graphs with their facts, so it is above the memory target. Planned fix:
  drop sources and facts after resolution and intern paths (11 O7).
- **Open item 2.** Warm `diff` needs the blob-OID fact cache (CC-120).

## 7. Findings on real commits

`scripts/replay.ts` replayed the last non-merge JS/TS commits of four fixtures, 30 commits in total. I
labelled every finding against the commit's own diff.

| Fixture | Commits | Quiet | Findings | Correct | Notes |
|---|---|---|---|---|---|
| ky | 10 | 6 | 6 added edges, 1 reversal, 1 new package (test-only) | all | The reversal is the known `7f0137d` case |
| nest | 10 | 9 | 3 added edges into the new `is-thenable` helper | all | Matches the commit ("extract the duplicate isThenable guard") |
| trpc | 5 | 4 | 2 moves | all | Test files renamed; no false added or removed edges |
| bulletproof-react | 5 | 1 | 77 added and 28 removed edges in refactors, 2 moves, 1 new package (`react-router`), 3 hub edges | all | Edges through `@/` aliases verified. The 3 hub edges come from `*.stories.tsx` files |

- **Finding precision:** 1.0 on this sample (every finding is a real structural change).
- **Quiet rate:** 20 of 30 commits (67%), against the Phase 2 target of ≥ 70%.
- **Noise to fix next:** Storybook files (`*.stories.*`) should be treated like tests for hub edges and
  layering. This sample is small. The 100-PR labelled set (13 §4) remains the real gate.

## 8. Independent review (two fix cycles)

| Round | Findings | Outcome |
|---|---|---|
| 1 | Five Major, reproduced: (1) the per-directory cache ignored per-file tsconfig ownership; (2) pnpm column-0 and flow lists were dropped; (3) `declare module "*"` turned every package into `*`; (4) a slot left stale by a re-clone broke every run; (5) no lock on shared snapshot slots | Fixed in `171d00f` and `7ac8d0e`, together with exports wildcard precedence, glob ReDoS, `#imports` into `node_modules`, legacy worktree cleanup, repeated JSON reads, and test-cache isolation |
| 2 | Two Major: races in the slot lock (crash on ENOENT, stealing a half-written lock); the ambient check skipped real ambient files (16 false unresolved imports in VS Code) | Fixed in `53e1e75`: link-based atomic lock with token-checked release; module syntax detected by oxc; glob caps; memoised tsconfig lookup, which cut tsconfig lookups on VS Code from 1.7 s to 0.7 s |
| 3 (final) | One Major left (L1, §9); three Minor | Not fixed: the two-cycle limit was reached |

## 9. Still open

- **L1 (Major): taking over a stale lock is not safe under contention.**
  - If two processes break the same stale lock, they can both hold it.
  - Or a lock can be left behind naming a live process that no longer holds it, which blocks waiters for up to 10 minutes.
  - Stale locks are common, because no SIGINT/SIGTERM handler releases them (every Ctrl-C leaves one).
  - Fix: a separate `.break` guard taken before breaking a stale lock, and a token re-check under that guard instead of rename-and-put-back. Plus signal handlers, and a stale-injection case in `lock.test.ts`.
- **L2 (Minor): the lock fails where hard links are unsupported.** This includes exFAT, FAT32 and some network mounts, and matters when the cache is placed there. An unreadable lock never counts as stale. Fix: fall back to `wx` create + `fsync`; treat an empty or unreadable lock as stale after a few seconds.
- **L3 (Minor): glob patterns spread over several segments can still backtrack for over 100 s.** Patterns skipped by the caps are dropped without a warning. Fix: cap stars across the whole pattern, or match one segment at a time; warn when a pattern is skipped.
- **L4 (Minor): the legacy-cleanup marker is written before cleanup succeeds.** A race on `readdirSync` can also fail a run.

- **Linux:** a first CI run (needs a draft pull request).
- **Memory:** `diff` peak RSS on VS Code-sized repos (§6).
- **Storybook files:** treat them as non-production (§7).
- **Working-tree renames:** against the working tree, only staged renames are detected.
- **esbuild-comparable precision:** reported but not gated until more fixtures exist.
