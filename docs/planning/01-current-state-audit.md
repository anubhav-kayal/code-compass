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
| Neo4j graph with CALLS, IMPORTS, CONTAINS, EXTENDS, IMPLEMENTS | Partial. `RESOLVES_TO` (internal import) edges are **0 for ky, flask and cobra, and 54 of 6,865 for nest**. CALLS come from a bare-name regex **[Measured]** | §4.3 |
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
| G-10 | The **whole repo is written in a single Neo4j transaction** (plus a second one for relationships). This risks transaction memory limits on large repos **[Hypothesis — nest succeeded, see 11]** | `buildCallGraph.ts:26,35` | |
| G-11 | No uniqueness constraints, only indexes (Community Edition limitation, noted in code). Correctness relies on MERGE discipline | `neo4j/client.ts:70-88` | **[Verified]** |
