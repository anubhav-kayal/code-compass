# 01 — Current-State Repository Audit

> Scope: `main` at `8854fed` (2026-09-19), 71 commits, ~5.8k lines of TypeScript across 71 tracked source files
> (server ≈ 3.0k, client ≈ 2.0k). Every server file was read in full. The client was read in full by a
> separate review pass, and its key claims were spot-checked against the code.
> Tags: **[Verified]** read in code · **[Measured]** produced by `evidence/scripts/*` (raw output in
> `evidence/raw/`) · **[Hypothesis]** · **[Recommendation]**.

## 1. What Code Compass is today

Code Compass is a self-hosted web app. You paste a public GitHub URL. The server clones the repo, extracts
symbols and imports with regular expressions, embeds code chunks with an LLM embedding model, writes a graph
to Neo4j, and then offers three things: RAG chat with citations, search, and a vis-network graph view.

- **Problem it tries to solve:** "help me understand an unfamiliar repository by asking questions about it".
- **Runtime footprint:** Node API and a Vite client, plus **MongoDB, Neo4j, Redis and an OpenAI-compatible
  LLM** (Ollama by default) — five processes before the first useful answer
  (`docker-compose.yml`, `.env.example`).
- **Supported input:** public `github.com` URLs only (`server/src/utils/githubUrl.ts:17-45`). Local paths,
  other hosts and private repos are not supported (no token is ever passed to `git clone`,
  `pipelines/ingestion/cloneRepo.ts:24`).

### 1.1 Repository at a glance

| Area | Facts |
|---|---|
| History | 71 commits by one author, in three bursts: 52 on 2026-06-11, 9 on 08-19, 10 on 09-19 **[Verified, `git log`]** |
| Tests | None. No test runner configured in either workspace **[Verified]** |
| CI/CD | None (no `.github/`) **[Verified]** |
| License | **None.** Legally, the code is "all rights reserved" **[Verified]** |
| Lint | `npm run lint` fails: ESLint 8 has no config and the `src/` pattern matches nothing (`evidence/raw/build-health.txt`) **[Measured]** |
| Type-check / build | `tsc --noEmit` passes for server and client; `npm run build` passes; the client bundle is 799 kB in one chunk **[Measured]** |
| Install | **`npm install` fails on Node 26**: the declared-but-unused `tree-sitter@0.21.1` native addon does not compile (`evidence/raw/npm-install-failure.txt`). Works with `--ignore-scripts` **[Measured]** |
| Dependencies | No lockfile is committed. A fresh install has 18 advisories: 4 critical (simple-git, mongoose/mongodb), 3 high (openai, vite, zod) (`evidence/raw/npm-audit-summary.txt`) **[Measured]** |
| Working copy | The repo lives on an exFAT external SSD. macOS writes `._*` AppleDouble files everywhere, including `.git/objects/pack/._pack-*.idx`, so every git command prints `non-monotonic index` errors. `.gitignore` does not exclude `._*` **[Verified]** |

## 2. End-to-end execution flow

```mermaid
sequenceDiagram
  autonumber
  participant U as Browser (client/)
  participant A as Express API (server/src/app.ts)
  participant Q as Bull queue (Redis)
  participant P as Ingestion pipeline
  participant G as git / GitHub
  participant L as LLM endpoint (Ollama)
  participant M as MongoDB
  participant N as Neo4j
  U->>A: POST /api/repos {githubUrl}
  A->>M: upsert Repo(status=pending) (jobs/indexRepoJob.ts:40)
  A->>Q: add job (attempts:3) (indexRepoJob.ts:62)
  A-->>U: 202 {repoId}
  Q->>P: process (same Node process, indexRepoJob.ts:14)
  P->>G: git clone --depth 1 into server/temp/repo-<ts> (cloneRepo.ts:18-28)
  P->>P: list files, detect language by extension (detectLanguages.ts)
  P->>P: regex parse symbols/imports/exports (ast-parser/parser.ts)
  P->>P: chunk by symbol, 200-line split, 5-line overlap (chunker/*)
  P->>L: embeddings, batches of 20 (embedder/embedChunks.ts:5)
  P->>M: Chunk.insertMany (pipeline.ts:65)  ← never deletes old chunks
  P->>N: clearRepo + one write tx: File/Function/Class/Import + CALLS/EXTENDS (buildCallGraph.ts)
  P->>M: Repo.status=ready
  U->>A: GET /api/repos/:id (poll every 2 s)
  U->>A: POST /api/chat {repoId, message}
  A->>L: embed question
  A->>M: $reduce dot-product over ALL chunks of the repo (rag/retriever.ts:22-60)
  A->>M: regex keyword scan (retriever.ts:75-123)
  A->>N: callers/callees of top symbol, else whole-repo architecture dump (chatController.ts:40-59)
  A->>L: chat completion with the first 500 chars of 5 chunks (chatController.ts:32-35)
  A-->>U: answer + sources
```

## 3. Feature inventory: claimed vs real

| Feature (README) | Status | Evidence |
|---|---|---|
| "AST-Based Code Chunking" | **Not AST.** Line-oriented regexes (`parser.ts:70-78, 239-240, 285, 331-334`). The `tree-sitter` dependency is never imported **[Verified]** | §4.2 |
| Per-language visitors (JS/TS/Python/Go) | Partial. Symbol extraction is decent for plain JS, Python and Go; poor for modern TS (recall 0.25 on ky). Imports miss every multi-line, type-only, namespace and re-export form **[Measured]** | `evidence/raw/parser-accuracy-*.json` |
| Neo4j graph with CALLS, IMPORTS, CONTAINS, EXTENDS, IMPLEMENTS | Partial. `RESOLVES_TO` (internal import) edges are **0 for ky, flask and cobra**. For nest the harness recovers 0.8% of 6,865 truth edges, and the end-to-end run wrote 58 `RESOLVES_TO` edges. CALLS come from a bare-name regex **[Measured]** | §4.3 |
| `DEFINES`, `DEPENDS_ON`, `Variable` nodes | **Documented, never written** (`services/neo4j/schema.ts:24-47` vs `buildCallGraph.ts`) **[Verified]** | |
| "Hybrid RAG — vector search + **BM25**" | Vector search is a brute-force aggregation. "BM25" is a regex term-presence fraction (`retriever.ts:75-123`) **[Verified]** | §4.5 |
| "MongoDB **Atlas Vector Search**" | **Not used.** Plain `$reduce` over every chunk (`retriever.ts:22-47`) **[Verified]** | |
| Natural-language chat with citations | Works, but the LLM only sees the **first 500 characters** of each of 5 chunks (`retriever.ts:70`, `chatController.ts:32-35`) **[Verified]** | §4.5 |
| Graph-aware search (callers, callees, impact) | API exists (`graphRoutes.ts`). **The UI calls none of the callers/callees/impact/dependencies/architecture endpoints** **[Verified]** | client review |
| Impact analysis (multi-hop) | Name-only matching. The function name is not tied to a file, so same-named functions merge (`graphContext.ts:95-114`) **[Verified]** | |
| Interactive graph visualisation | Renders up to 500 arbitrary nodes. Edges are not restricted to those nodes (dangling). Filter/dim updates create ghost edges (`GraphView.tsx:93-204`) **[Verified]** | §4.7 |
| Zustand state, `hooks/`, `store/`, FileTree, `ws.ts` SSE streaming | **Do not exist** (README project tree) **[Verified]** | |
| GitHub webhook re-index | Implemented with correct HMAC verification (`services/github/webhook.ts:5-17`). Re-index duplicates all chunks (§4.1) **[Verified]** | |
| Languages | 21 detected by extension (`utils/languageDetect.ts:1-23`), **4 parsed**. The other 17 are chunked as whole files with no symbols **[Verified]** | |
| Streaming responses | `streamChatCompletion` exists (`llm/provider.ts:42`) but is unused **[Verified]** | |
| Text-to-Cypher | Prompt exists (`llm/prompts.ts:8-12`, `buildCypherPrompt`), unused (fortunately, see 05) **[Verified]** | |

## 4. Module-by-module findings

### 4.1 Ingestion and job lifecycle (`server/src/pipelines/ingestion/`, `server/src/jobs/`)

| # | Finding | Where | Tag |
|---|---|---|---|
| I-1 | **Re-indexing appends a full second copy of every chunk.** Old chunks are never deleted. ky: 524 → 1,048 chunks with 524 distinct `(file, start, end)` keys after one reindex | `pipeline.ts:63-66` | **[Measured]** `e2e-results.jsonl` |
| I-2 | **Deleting a repo orphans all its data.** Only the `Repo` document is removed; chunks, IndexJobs, conversations and Neo4j nodes remain. ky after delete: 1,048 chunks, 2 jobs, 736 Neo4j nodes | `repoController.ts:27-31` | **[Measured]** |
| I-3 | **One empty source file fails the whole repo.** An empty `__init__.py` yields a chunk with `content: ""`, Mongoose's `required` validator rejects `insertMany`, and the job fails *after* all embeddings were computed. pallets/flask (3 empty `__init__.py`) cannot be indexed | `chunkCode.ts:46-62`, `Chunk.ts:35` | **[Measured]** |
| I-4 | **Bull retries re-run the entire pipeline** (re-clone, re-parse, re-embed) on deterministic failures like I-3: three attempts with exponential backoff. Each failed attempt also creates a new IndexJob row | `indexRepoJob.ts:62-65`, `queue.ts:5-12` | **[Measured]** flask: 3 failed jobs |
| I-5 | Indexing runs inside the API process (`indexQueue.process` is registered on import), so a CPU- or memory-heavy parse competes with request handling | `indexRepoJob.ts:14` | **[Verified]** |
| I-6 | `queueIndexJob` upserts `status: "pending"` before checking for an in-flight job. That overwrites `indexing`, and the in-flight check always runs. There is no locking, so two concurrent requests can enqueue two jobs | `indexRepoJob.ts:40-60` | **[Verified]** |
| I-7 | No limits on repo size, file count, file size, clone time or disk use. Files are read whole into memory and the content of the **whole repo is held in RAM** until the graph is built (`ParsedFile.content`) | `fileUtils.ts:37-54`, `parser.ts:28-54` | **[Verified]** |
| I-8 | **No binary-file detection.** On a non-APFS volume the clone contains macOS `._*.ts` files; ky indexed 198 "files", 99 of them binary AppleDouble blobs that were embedded and stored as code | `fileUtils.ts:37-54`, `languageDetect.ts:25-28` | **[Measured]** |
| I-9 | Hidden directories are skipped wholesale (`.github/`, `.storybook/`, …) and generated or minified files are not. `*.min.js` and bundles are indexed | `fileUtils.ts:43` | **[Verified]** |
| I-10 | Clones go to `server/temp/repo-<Date.now()>` inside the source tree. A crash between clone and `finally` leaks the directory | `cloneRepo.ts:6,18`; `pipeline.ts:106-110` | **[Verified]** |
| I-11 | Stage progress is coarse (0 → 50 → 85 → 100) and "embed" and "chunk" complete together, so users see no feedback during the longest stage (embedding) | `pipeline.ts:58-69` | **[Measured]** transitions |

### 4.2 Parser (`server/src/pipelines/ast-parser/parser.ts`)

A line-by-line regex scanner, scored against compiler ground truth (TypeScript compiler API, Python `ast`,
Go `go/parser`) on five pinned public repos:

| Fixture (commit) | Lang | Files | Symbols P / R | Import specifiers P / R | **Internal module edges P / R** (truth edges) |
|---|---|---|---|---|---|
| sindresorhus/ky `1feef4d` | TS | 99 | 0.67 / **0.25** | 0.95 / 0.63 | — / **0.00** (185) |
| expressjs/express `43fca52` | JS (CJS) | 142 | 0.99 / 0.97 | 1.00 / 0.83 | 1.00 / 0.92 (154) |
| pallets/flask `49943b5` | Python | 83 | 0.98 / 1.00 | 0.97 / 1.00 | — / **0.00** (184) |
| spf13/cobra `adbc881` | Go | 36 | 1.00 / 0.99 | 0.99 / 1.00 | — / **0.00** (12) |
| nestjs/nest `b60a70f` | TS | 2,307 | 0.91 / 0.76 | 1.00 / 0.79 | 1.00 / **0.008** (6,865) |

Source: `evidence/raw/parser-accuracy-*.json`, produced by `evidence/scripts/parser-accuracy.ts` **[Measured]**.
"—" means Code Compass produced no edges at all.

What the numbers mean:

- **Old-style CommonJS JavaScript works** (express). Everything that makes modern TypeScript modern does
  not. Of nest's import statements, the parser missed **834 of 839 multi-line imports, 513 of 514
  re-exports, 329 of 349 `import type`, 88 of 94 `import * as`, and 53 of 55 dynamic `import()`**. The cause
  is that imports are matched one physical line at a time (`parser.ts:331-336`) and the patterns do not
  cover these forms.
- **Symbol misses in TS**: `#private` methods (`\w` excludes `#`), getters/setters, class-field arrow
  functions, decorated members. **False positives**: any `const x = foo(() =>` is recorded as a function
  named `x` (`parser.ts:72`). Example: `const text = await ky.#raceBodyRead(async () => …)` becomes
  function `text`.
- **Brace depth for class membership** is counted on raw lines without stripping strings or comments
  (`parser.ts:157-163`), unlike `findBraceBlockEnd`. Block comments are never stripped (`:197-231` handles
  only `//`).
- **Python false positives come from docstrings**: `class and has ``@property`` …` inside a docstring
  becomes a class named `and`; prose lines starting with `import` become imports
  (`"name of your application.  For example the Flask-SQLAlchemy"`). Trailing `# noqa` comments become
  part of the module name (`"dotenv  # noqa: F401"`). Nested functions are labelled `method` because
  `indent > 0` (`parser.ts:247`).
- **Go** extraction is the most accurate. It misses generic functions `func F[T any](` (`parser.ts:285`)
  and grouped `type ( … )` declarations (`:298`). Exports are only computed for functions, not types
  (`:457-461`).

### 4.3 Import resolution and the call graph (`server/src/pipelines/graph-builder/`)

| # | Finding | Where | Tag |
|---|---|---|---|
| G-1 | **ESM-style TS imports never resolve.** Modern TS writes `import { X } from './foo.js'` for `foo.ts` (NodeNext / Node16). The resolver only appends extensions, so `./foo.js` is never mapped to `foo.ts`. This alone zeroes ky and nest | `resolveImports.ts:21-38` | **[Measured]** |
| G-2 | **tsconfig `paths`/`baseUrl` and workspace packages are ignored.** In nest, `@nestjs/common` → `packages/common/index.ts` is treated as external | `resolveImports.ts:5-7` | **[Measured]** |
| G-3 | **Python relative imports resolve to the wrong path.** `.models` is joined as `dir/.models`, and multi-dot (`..`) forms are not handled. Absolute imports of the project's own package (`from flask import …` inside `src/flask`) are treated as external | `resolveImports.ts:5-7, 24-25` | **[Measured]** 0 / 184 |
| G-4 | **Go internal imports never resolve.** Module paths (`github.com/spf13/cobra/doc`) are "external" and `go.mod` is never read | `resolveImports.ts:5-7` | **[Measured]** 0 / 12 |
| G-5 | **CALLS edges are bare-name regex matches** `(\w+)\s*\(` over the caller's line range, including comments and strings. The receiver is discarded (`obj.save()` → `save`) | `relationshipExtractor.ts:25-29` | **[Verified]** |
| G-6 | Ambiguity is high. Among call sites whose name matches some defined function, the name is defined **more than once** in 50% (flask) to 70% (nest) of cases. The resolver then picks a same-file match or the only global match, so plausible-but-wrong edges are likely **[Measured counts; precision of edges = Hypothesis, see 13-testing-strategy]** | `buildCallGraph.ts:208-257`; `callStats` in harness | |
| G-7 | **Symbol identity is `(name, filePath, repoId)`.** Two classes in one file with `render()`/`constructor()` merge into one `Function` node and their CALLS edges are conflated | `buildCallGraph.ts:86,98` | **[Verified]** |
| G-8 | Nested functions are double-attributed: an outer function's line range contains the inner function's calls | `relationshipExtractor.ts:19-23` | **[Verified]** |
| G-9 | `implements` is only detected when it directly follows the class name, so `class A extends B implements C` misses `C`. Python and Go inheritance and embedding are not extracted | `relationshipExtractor.ts:50-60` | **[Verified]** |
| G-10 | The **whole repo is written in a single Neo4j transaction** (plus a second one for relationships). This risks transaction memory limits on large repos. nest (21,327 nodes) still succeeded, so the limit was not reached at that size **[Measured]** | `buildCallGraph.ts:26,35` | |
| G-11 | No uniqueness constraints, only indexes (Community Edition limitation, noted in code). Correctness relies on MERGE discipline | `neo4j/client.ts:70-88` | **[Verified]** |

### 4.4 Chunker and embedder (`server/src/pipelines/chunker/`, `embedder/`)

| # | Finding | Where | Tag |
|---|---|---|---|
| C-1 | **Code outside symbols is dropped.** If a file has at least one symbol, only symbol ranges are chunked. Top-level statements (route registration, `app.use(...)`, test bodies, module constants) never reach the index. Non-blank line coverage: ky 17%, nest 40%, express 46%, flask 88%, cobra 88% | `chunkCode.ts:12-40` | **[Measured]** |
| C-2 | **Nested symbols are duplicated.** A class chunk contains its methods, and each method is chunked again. In flask, chunk text is 1.23× the source size | `chunkCode.ts:16-38` | **[Measured]** |
| C-3 | Chunks are capped by line count (200 lines), not tokens, so a single long line can produce a chunk of 9 KB+ (max observed 9,253 chars). Minified files would produce far larger chunks **[Hypothesis]** | `chunkStrategies.ts:1-24` | **[Measured]** max |
| C-4 | Overlap lines are prepended, but `startLine` is shifted by a fixed 5 even when the previous piece is shorter | `overlapStrategy.ts:8-20` | **[Verified]** |
| C-5 | Per-file metadata (`imports`, `exports`, `functions`) is copied into every chunk, and `dependencies` duplicates `imports` | `chunkCode.ts:80-88` | **[Verified]** |
| C-6 | Embeddings are computed sequentially in batches of 20, all held in memory, then written in one `insertMany`. A failure in any later stage discards all embedding work | `embedChunks.ts:5-31`, `pipeline.ts:63-66` | **[Verified]** |
| C-7 | `EMBEDDING_DIMENSION` is read but never used. Changing the embedding model silently corrupts similarity: `$zip` truncates to the shorter vector | `config/index.ts:22-25`, `retriever.ts:30` | **[Verified]** |
| C-8 | Dead code: `mergeSmallChunks`, `estimateTokens` | `overlapStrategy.ts:23`, `chunkStrategies.ts:33` | **[Verified]** |

### 4.5 Retrieval, chat and search (`server/src/services/rag/`, `api/controllers/`)

| # | Finding | Where | Tag |
|---|---|---|---|
| R-1 | **The LLM sees at most 5 × 500 characters of code** per question (`snippet: c.content.slice(0, 500)`, then `.slice(0, 5)`). Most function bodies are cut off, so answers about behaviour are produced from truncated code | `retriever.ts:70`, `chatController.ts:32-35` | **[Verified]** |
| R-2 | When no symbol-anchored context is found, the **entire repo's file→functions/classes listing** is put in the prompt (11.4 KB for ky, 15.7 KB for cobra, **425 KB for nest**). In the cobra chat run every one of 5 questions reported exactly 2,050 prompt tokens, and all 5 answers were ungrounded (e.g. "it does not contain a specific question"). So the prompt is truncated at the model's context window and the question itself is lost **[Measured symptom; cause = Hypothesis]** | `chatController.ts:54-56`, `graphContext.ts:55-71` | **[Measured]** sizes |
| R-3 | Vector search is a full scan: a `$reduce` dot product over every chunk of the repo per query (ky 194 ms and cobra 218 ms for about 500–650 chunks; **nest 1,262 ms for 12,629 chunks**) | `retriever.ts:22-60` | **[Measured]** |
| R-4 | `minScore = 0.5` is a hard cut-off applied *after* `$limit topK`, so semantic results can silently disappear and only regex keyword hits remain | `retriever.ts:18,63` | **[Verified]** |
| R-5 | Keyword search is an unanchored case-insensitive regex over `content` (unindexed), takes the first `limit × 3` matches in natural order, *then* ranks them. Ranking is therefore by insertion order, not relevance | `retriever.ts:91-97` | **[Verified]** |
| R-6 | The graph target symbol is chosen by regex on the question (`function|method|class <name>`) or the top retrieved chunk. The lookup is by name only, across all files | `chatController.ts:42-51`, `graphContext.ts:18-53` | **[Verified]** |
| R-7 | A conversation is loaded by id without checking it belongs to `repoId`, so histories from different repos can mix | `chatController.ts:14-16` | **[Verified]** |
| R-8 | No streaming. The client waits for the full completion | `chatController.ts:66`, `ChatPanel.tsx` | **[Verified]** |
| R-9 | Symbol search uses label-less `MATCH (n) WHERE n.repoId…`, which scans all nodes and returns `Import` nodes as "symbols" | `searchController.ts:14-19, 73-78` | **[Verified]** |

### 4.6 API surface (`server/src/api/`, `server/src/app.ts`)

- Routes: `/api/repos` (CRUD, reindex, stats), `/api/chat` (+conversations), `/api/search` (+symbols), and
  `/api/graph` (callers, callees, dependencies, architecture, repo, impact). `/webhooks/github` sits outside
  the API-key gate (`app.ts:30-31`). **[Verified]**
- **What is done well:** Zod validation on most routes (`validateRequest.ts`); strict GitHub URL parsing that
  blocks SSRF-style hosts (`githubUrl.ts:17-45`); constant-time webhook HMAC check (`webhook.ts:12-16`); and
  variable-length Cypher depth clamped before interpolation (`graphContext.ts:13-16`). **[Verified]**
- **Gaps:**
  - `/graph/dependencies`, `/graph/architecture` and `/graph/repo` have no validation (`graphRoutes.ts:17-19`).
  - `repoId` for graph routes is any string.
  - `express.json` keeps a raw-body copy of *every* request up to 10 MB, though only the webhook needs it
    (`app.ts:19-26`).
  - Errors from `start()` are only logged, so the process exits on a DB connection failure through
    `process.exit(1)` inside the connectors (`config/database.ts:10`, `config/neo4j.ts:15`).
  - There is no graceful shutdown (Bull, Neo4j driver, Mongo).
- **`GET /api/graph/repo` returns dangling edges.** It fetches 500 arbitrary nodes and, separately, 2,000
  arbitrary relationships. Dangling edges: ky 238 of 678 (35%), cobra 482 of 2,000 (24%)
  (`graphController.ts:41-73`). **[Measured]**

### 4.7 Client (`client/src/`)

Summary of the client review (details in [04-existing-architecture.md](04-existing-architecture.md) and
[19-ui-plan.md](19-ui-plan.md)):

- **Navigation:** view state in `useState` (`App.tsx:11-16`). There is no router, so no deep links, the back
  button does not work, and a refresh loses state. Search and Graph remount on every tab switch.
- **GraphView:**
  - Edges are created **without IDs** (`GraphView.tsx:93-102`), but updated by synthetic IDs (`:166, :191,
    :199`). `DataSet.update` therefore inserts empty edges, so filtering and dimming never affect real edges.
  - Filtering is O(E²) (`visibleEdges.includes(e)` inside `edges.forEach`, `:165-166`) and runs on every
    keystroke.
  - It is a whole-repo barnesHut layout on the main thread.
  - A debug global `window.__ccGraph` is left in (`:115`).
- **CodeViewer:** uses the `Light` build of react-syntax-highlighter but never registers a language, so code
  is rendered unhighlighted (`CodeViewer.tsx:2`).
- **Pollers:** they are not cleared on unmount. LandingHero's poller can later switch the user to another
  repo (`LandingHero.tsx:128-146`; `RepoManager.tsx:61-74`).
- **API key exposure:** `VITE_API_KEY` is baked into the public bundle and sent as `x-api-key`
  (`services/api.ts:3-10`).
- **Accessibility:** almost no ARIA. The `text-fade` token (#56688c) is about 3.3–3.5:1 on the dark panels,
  which fails WCAG AA (`tailwind.config.js`).
- **Unused API:** 11 of 18 API wrappers are never called, including all graph analysis endpoints.
- **Missing dependency:** `vis-data` is imported but not declared.

## 5. Architectural decisions already made (and the assumptions under them)

| Decision | Implicit assumption | Holds? |
|---|---|---|
| Web app with a server-side clone | Users will paste public GitHub URLs into a hosted UI | Weak: private repos are not supported at all; local-first tools dominate the category (03 §7) |
| Neo4j for the graph | Graph queries need a graph database | No: queries are 1–5 hop traversals over at most ~10⁵ edges, which an in-memory adjacency list handles (see 07) |
| MongoDB for vectors | Atlas Vector Search would be used | No: brute-force aggregation on Community; no vector index |
| Regex parsing "extensible to tree-sitter" | Regex is good enough to start | No for TS, Python and Go resolution (§4.2–4.3) |
| LLM chat as the primary interface | Users want answers in prose | Contested: free alternatives exist, and answers are only as good as retrieval, which is truncated (R-1) |
| Bull queue in-process | Indexing is cheap | No: embedding dominates time; failures retry the full pipeline |

## 6. What is worth preserving

- **Ideas and policies:**
  - "Drop ambiguous calls rather than guess" (`buildCallGraph.ts:201-207`).
  - Resolving imports against the *actual file set* rather than guessing (`resolveImports.ts:9-13`).
  - Clamping graph depth (`graphContext.ts:13-16`).
  - Strict URL validation (`githubUrl.ts`).
  - Constant-time HMAC (`webhook.ts`).
- **Assets:** the name, the brand mark (`client/src/components/ui/CompassMark.tsx`), and the visual
  language of the client theme as a starting point.
- **Lessons:** what the accuracy harness exposed (ESM `.js` specifiers, Python packages, Go modules) becomes
  the regression suite for the next engine ([13-testing-strategy.md](13-testing-strategy.md)).

Little of the code itself carries over to the recommended direction. The reasons are in
[06-product-direction.md](06-product-direction.md) and [07-target-architecture.md](07-target-architecture.md).
