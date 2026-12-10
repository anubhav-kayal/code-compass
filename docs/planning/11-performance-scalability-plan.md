# 11 — Performance and Scalability Plan

> Every baseline number below is **[Measured]** on an Apple Silicon laptop (environment in
> `evidence/README.md`). Targets are **[Recommendation]**. The benchmark suite in §5 enforces them in CI.

## 1. Baseline A: the current system (v0 RAG stack)

| Repo | Files* | Index time | Of which embedding | Peak server RSS | Storage | Search latency |
|---|---|---|---|---|---|---|
| ky | 198 | 24.2 s | ≈ 15 s | 173 MB | 524 chunks | 194 ms |
| cobra | 72 | 36.2 s | — | 191 MB | 654 chunks | 218 ms |
| nest | 4,614 | **448 s** | **412 s (92%)** | **720 MB** | 12,629 chunks, ≈ 12 KB each | **1,262 ms** |
| flask | — | failed after 54.5 s (×3 retries) | — | — | 0 | — |

\* Including AppleDouble `._*` files, which the walker indexes (half of ky and cobra).

**Bottlenecks:**
1. Embedding is serial batches of 20 through Ollama, about 31 chunks/s.
2. Vector search is a full-collection `$reduce` scan, linear in chunks.
3. `/graph/architecture` returns 425 KB for nest, and chat puts it into the prompt.
4. Neo4j writes the whole repo in one transaction.

None of these exist in the target architecture. Baseline A is recorded here to show the contrast, not to
be optimised.

## 2. Baseline B: the target engine (spike)

From `evidence/raw/bench-engine.jsonl`, single-threaded, cold, no cache:

| Repo | JS/TS files | Source MB | Read | Parse (oxc) | Resolve | Peak RSS |
|---|---|---|---|---|---|---|
| ky | 99 | 1.1 | 23 ms | 17 ms | 2 ms | 112 MB |
| nest | 2,389 | 8.2 | 227 ms | 111 ms | 47 ms | 205 MB |
| **VS Code** (`8210c00`) | **16,787** | **246** | 2.3 s | **2.9 s** | **0.43 s** (194k specifiers) | 1.38 GB |

End-to-end `diff` spike (two full snapshots plus all analyses, `evidence/raw/spike-diff*.json*`):

| Repo | Edges | Median time (two snapshots) | Peak RSS |
|---|---|---|---|
| ky | 185 | 196 ms | — |
| nest | 6,866 | 1,328 ms | — |
| VS Code | 179,128 | 40.9 s | 1.44 GB |

**What the gap between the tables shows.** VS Code takes 5.6 s for read, parse and resolve, against
≈ 20 s per snapshot in the diff spike. The difference is spike overhead, not inherent cost:
- **(a)** it materialises the full JS AST (`result.program`) to find `require()` and `import()` calls;
- **(b)** it computes line numbers with `src.slice(0, off).split("\n")`, which is O(n²) on large files;
- **(c)** it parses both snapshots fully, with no cache, although only 3 files differed.

Each has a direct fix (§3).

## 3. Engine optimisations, in order of expected gain

| # | Optimisation | Expected effect | Evidence |
|---|---|---|---|
| O1 | **Content-addressed fact cache** (blob OID → FileFacts). In a PR, base and head share more than 99% of blobs, so the second snapshot is almost free. Warm runs re-parse only changed blobs | Cold diff ≈ 1× snapshot; warm diff ≈ resolution plus analyses | 3 changed files of 16,787 in the VS Code run |
| O2 | **Do not materialise the AST** unless the file needs it. Use oxc's module record (`staticImports`, `staticExports`, `dynamicImports` spans); only walk for `require(` when the source contains that substring | Removes most of the per-snapshot overhead seen in §2 | Parse-only 2.9 s vs ≈ 20 s per snapshot |
| O3 | **Line index**: precomputed newline offsets plus binary search | O(n log n) instead of O(n²) | — |
| O4 | **Worker pool** (`worker_threads`, `os.availableParallelism() − 1`) for read+parse; resolution stays on the main thread (shared caches) | Near-linear on cold runs; oxc docs recommend `parseSync` in workers over the async API | — |
| O5 | **git object reads** via one `git cat-file --batch` process instead of a worktree checkout, for the base snapshot | Avoids writing 246 MB to disk per base | VS Code checkout dominated wall time in setup |
| O6 | **Skip rules**: generated/vendored globs (`**/*.min.js`, `dist/`, `vendor/`, lockfiles), files over 1 MB (configurable), binary (NUL byte), `._*` | Bounded worst case | 01 I-7…I-9 |
| O7 | **Memory**: drop source strings after extraction; store facts compactly (interned paths, numeric IDs, typed arrays for adjacency) | Target: VS Code under 600 MB | 1.38 GB peak holding all sources |
| O8 | **Incremental resolution** (later): re-resolve only importers whose specifiers could be affected by added/removed files or config changes | Warm diff on 50k files ≤ 2 s | — |

## 4. Targets (v0.1 → v1.0)

| Scenario | Repo size (JS/TS + Python files) | v0.1 target | v1.0 target |
|---|---|---|---|
| `diff`, warm cache, typical PR | 5k | ≤ 3 s | ≤ 1.5 s |
| `diff`, cold (CI without cache) | 5k | ≤ 15 s | ≤ 8 s |
| `diff`, cold | 20k (VS Code class) | ≤ 60 s | ≤ 25 s |
| `diff`, warm | 20k | ≤ 10 s | ≤ 4 s |
| `check` (single snapshot), cold | 5k | ≤ 8 s | ≤ 4 s |
| Peak RSS | 20k | ≤ 1 GB | ≤ 600 MB |
| Action end-to-end (setup + run + comment) | 5k | ≤ 45 s | ≤ 30 s |
| Viewer: time to interactive, folder map | 20k files / ~500 folders | ≤ 1.5 s | ≤ 1 s |
| HTML report size | 20k | ≤ 5 MB | ≤ 3 MB |

**Scale limit stated in the README:** v1 is designed for repos up to about 50k source files. Larger
monorepos should use path filters (`--include packages/foo/**`) until O8 lands.

## 5. Benchmark suite

| Component | Detail |
|---|---|
| Location | `bench/` in the target repo; promoted from `evidence/scripts/bench-engine.ts` and `spike-diff.ts` |
| Corpus | Pinned by SHA: ky (small), express (CJS), nest (TS monorepo), a Python app and library (e.g. flask, a FastAPI app), a mixed repo, VS Code (large; weekly only) |
| Scenarios | `check` cold/warm; `diff` over 20 recorded PR ranges per repo, cold/warm; viewer load (Playwright) |
| Metrics | Wall time per stage (`--timings`), peak RSS (`/usr/bin/time -l` / `-v`), cache hit rate, files/s |
| Where | CI on every PR for small and medium repos (Linux runner); weekly for VS Code; results appended as JSON to a `bench-results` branch and charted |
| Regression gate | PR fails if a median scenario regresses more than 15% against the rolling baseline (3 runs, noise-guarded) |

## 6. Cache design and correctness

- **Location:** `.code-compass/cache.sqlite` in the repo (gitignored), or `$XDG_CACHE_HOME/code-compass/<repo-id>`
  for read-only checkouts. In CI the Action uses `actions/cache` keyed by `runner.os + plugin versions`.
- **Key:** `(blobOid, pluginId, pluginVersion)`. Content-addressed, so it can never be stale. Eviction is
  LRU by size, default cap 500 MB.
- **Never cached:** resolution and analyses (08 §4).
- **Corruption:** on any SQLite error, delete and rebuild, with a `doctor` message. The cache is always
  optional.

## 7. Scaling beyond v1 (not planned now)

- A persistent daemon (`code-compass serve` already holds the graph) for editor integrations.
- Sharded analysis per package for very large monorepos.
- A native (Rust) core. Only if profiling shows JS-side analysis dominates after O1–O8. oxc already does
  the heavy lifting natively.
