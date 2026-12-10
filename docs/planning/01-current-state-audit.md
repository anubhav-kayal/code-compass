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
