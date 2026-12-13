# Evidence

Every number tagged **[Measured]** in the planning documents comes from a file in this directory. The
scripts are read-only with respect to application source: they import the existing parser and graph
functions, or call the running API.

## Environment (2026-12-10)

| Item | Value |
|---|---|
| Machine | Apple Silicon macOS; repo on an exFAT external SSD (this matters: see "Known artefacts") |
| Node | v26.7.0 |
| Python / Go | 3.14.0 / go1.27.1 (ground-truth scripts only) |
| Docker | 29.8.2 (OrbStack); stack started with `docker compose -p code-compass up -d --pull never` |
| Ollama | 0.40.19 with `nomic-embed-text` and `llama3.2` |
| `oxc-parser` / `oxc-resolver` (spike only, not installed in the repo) | 0.162.0 / 11.25.0 |

### Fixtures (shallow clones of public repositories, pinned by SHA)

| Fixture | Language | Commit | Commit date |
|---|---|---|---|
| `sindresorhus/ky` | TS (ESM, NodeNext `.js` specifiers) | `1feef4d0774c` | 2026-12-09 |
| `expressjs/express` | JS (CommonJS) | `43fca52d28a4` | 2026-11-02 |
| `pallets/flask` | Python (src layout) | `49943b5a9441` | 2026-10-30 |
| `spf13/cobra` | Go | `adbc8813901b` | 2026-07-10 |
| `microsoft/vscode` (scale only, LFS filters disabled) | TS | `8210c0032203` | 2026-12-10 |
| `nestjs/nest` | TS monorepo, 2,307 TS/JS files | `b60a70f089f6` | 2026-12-08 |

The end-to-end runs index the default branch HEAD at run time through the API. Those clones can differ by a
few commits from the pinned fixtures above.

## Scripts

> `parser-accuracy.ts`, `spike-oxc-edges.ts` and `redos-check.ts` import the v0 server code, which was
> removed from the main line. Run them from a checkout of the tag `v0-rag` (`git worktree add ../cc-v0 v0-rag`).

| Script | What it measures | Run |
|---|---|---|
| `scripts/parser-accuracy.ts` | Symbols, imports, internal module edges, chunk coverage and call ambiguity of the **current** parser vs. compiler ground truth | `npx tsx docs/planning/evidence/scripts/parser-accuracy.ts <fixture-dir>...` |
| `scripts/truth_python.py` | Python ground truth (`ast`) | Called by the harness: `python3 -I truth_python.py <root> <files...>` |
| `scripts/truth_go.go` | Go ground truth (`go/parser`, `go.mod` module path) | Called by the harness: `go run truth_go.go <root> <files...>` |
| `scripts/e2e-measure.mjs` | Full pipeline: index time, progress transitions, peak RSS, Mongo/Neo4j counts, query latency, dangling edges, reindex/delete effects, chat answers | `MONGO_URI=<docker mongo> node e2e-measure.mjs <github-url> [--reindex] [--delete] [--chat] [--existing <repoId>]` |
| `scripts/redos-check.ts` | Parser time on adversarial long lines | `npx tsx docs/planning/evidence/scripts/redos-check.ts` |
| `scripts/spike-oxc-edges.ts` | Edge precision/recall of an oxc-parser + oxc-resolver engine vs. the same TS ground truth | `OXC_DIR=<dir with oxc installed> npx tsx spike-oxc-edges.ts <fixture-dir>...` |
| `scripts/spike-diff.ts` | Structural diff of real commits (edge delta, cycle classification, inferred layering, fan-in, affected tests) | `OXC_DIR=… npx tsx spike-diff.ts <repo> <depth> <base>..<head>...` |
| `scripts/bench-engine.ts` | Stage timings (list, read, parse, resolve) and peak RSS of the spike engine | `OXC_DIR=… npx tsx bench-engine.ts <repo-dir>` |
| `scripts/prototype-data.ts` | Real data for `ui/prototype.html` (ky file graph, nest areas, matrix, cycles, impact) | `OXC_DIR=… npx tsx prototype-data.ts <ky-dir> <nest-dir>` |

## Raw outputs and headline numbers

| File | Headline |
|---|---|
| `raw/build-health.txt` | Server and client `tsc --noEmit` pass; `npm run lint` fails (no ESLint config); client bundle 799 kB in one chunk |
| `raw/npm-install-failure.txt` | `npm install` fails on Node 26: the unused `tree-sitter@0.21.1` native build needs C++20 |
| `raw/npm-install-ignore-scripts.txt` | Install succeeds with `--ignore-scripts` |
| `raw/npm-audit-summary.txt` | 18 advisories: 4 critical, 3 high |
| `raw/parser-accuracy-*.json` | Internal-edge recall: ky 0/185, flask 0/184, cobra 0/12, nest 0.008 of 6,865, express 0.922 of 154 |
| `raw/redos-check.txt` | No catastrophic backtracking; worst case 89 ms at 80,000 repetitions |
| `raw/spike-oxc-edges.jsonl` | oxc engine: precision = recall = 1.000 on ky, express and nest (7,204 edges); nest parsed and resolved in 1.25 s |
| `raw/e2e-results.jsonl` | One JSON record per run (below) |
| `raw/spike-diff.jsonl` | 121 commits (61 nest, 60 ky): 87% quiet; 1 verified layering reversal (ky `7f0137d`); 0 new cycles; median 1.3 s (nest) |
| `raw/spike-diff-vscode.json`, `raw/spike-diff-vscode-time.txt` | VS Code `8210c00` (16,787 files, 179,128 edges): 40.9 s cold for two snapshots, 1.44 GB peak |
| `raw/bench-engine.jsonl` | VS Code parse 2.9 s, resolve 0.43 s, read 2.3 s; nest parse 111 ms, resolve 47 ms |
| `raw/ui-current-client.txt` | Current graph view freezes about 72 s on nest and draws no edges; axe: 1 serious contrast violation |
| `raw/bundled-api-key-canary.txt` | `VITE_API_KEY` appears verbatim in the built bundle |

### End-to-end runs (`raw/e2e-results.jsonl`)

| Repo | Result | Total | Peak RSS | Chunks | `RESOLVES_TO` edges | Dangling edges in `/graph/repo` |
|---|---|---|---|---|---|---|
| ky | ready | 24.2 s | 173 MB | 524 (1,048 after reindex) | 0 | 238 of 678 |
| flask | **failed** (empty `__init__.py` → chunk validation error, retried 3×) | 54.5 s | — | 0 | — | — |
| cobra | ready | 36.2 s | 191 MB | 654 | 0 | 482 of 2,000 |
| nest | ready | 448 s (412 s of it embedding) | 720 MB | 12,629 | 58 | **2,000 of 2,000** |
| cobra (`--existing`, chat only) | 5 of 5 answers ungrounded; `promptTokens` = 2,050 for every question | — | — | — | — | — |

Notes:
- **nest:** `graph/architecture` returned 425,298 characters, and chat sends this as fallback context.
  Chunk collection storage: 14,331 chunks, 166 MB, about 12 KB per chunk (embedding plus content).
- **ky reindex and delete:** the 1,048 orphaned chunks are still in the database after deleting the repo.
- **Chat:** a constant 2,050 prompt tokens across five different questions means the prompt was
  truncated at the model's context window. The question itself did not reach the model, which explains
  answers such as "you did not ask a specific question". The cause (Ollama's default context length) is a
  **[Hypothesis]** consistent with the symptom. One answer cited `._args_test.go`, an AppleDouble binary
  that was indexed as code.

## Known artefacts and caveats

- **AppleDouble files.** The working copy and the clones sit on an exFAT volume, so macOS writes a `._name`
  companion for every file. The current file walker indexes them (half of ky's and cobra's "files"). Git
  also prints `non-monotonic index .git/objects/pack/._pack-*.idx` on every command. Fix it locally with
  `dot_clean -m <dir>`, and add `._*` to `.gitignore` (05 TD-21).
- **Host MongoDB shadowing.** A Homebrew `mongod` on `127.0.0.1:27017` received the first ky run instead of
  the container. That data was removed. All later runs set `MONGODB_URI` to the container's address. The
  last cobra record's counts were taken from the wrong instance and are omitted in the JSON.
- **No exploit was executed** for the credential-helper issue (05 SEC-3). Only the git config was inspected.
- **Hand grading of chat** was done by the author of these documents and is a single-rater judgement.
