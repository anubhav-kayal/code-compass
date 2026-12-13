# 04 — Existing Architecture (as built)

> This documents the system **as it exists on `main` at `8854fed`**, not as the README describes it.
> Defects referenced here are catalogued with IDs in [01-current-state-audit.md](01-current-state-audit.md)
> and [05-technical-debt-and-security-audit.md](05-technical-debt-and-security-audit.md).

## 1. Deployment view

```mermaid
flowchart LR
  subgraph Browser
    C[React 18 SPA<br/>Vite dev server :3000<br/>proxy /api → :4000]
  end
  subgraph "Node process (server/src/app.ts)"
    API[Express routes<br/>/api/* + /webhooks/github]
    W[Bull worker<br/>indexQueue.process]
    API --- W
  end
  subgraph "docker-compose.yml"
    M[(MongoDB 7<br/>repos, chunks+embeddings,<br/>conversations, indexjobs)]
    N[(Neo4j 5 + APOC<br/>File/Function/Class/Import)]
    R[(Redis 7<br/>Bull queue)]
  end
  O[Ollama / OpenAI-compatible<br/>chat + embeddings]
  GH[github.com<br/>git clone over https]
  C -->|axios, x-api-key from VITE_API_KEY| API
  API --> M & N & R & O
  W --> GH
  W --> M & N & O
  W -->|clone dir| T[server/temp/repo-*]
```

- **One Node process** both serves HTTP and runs the indexing worker (`jobs/indexRepoJob.ts:14` registers
  the processor when `repoController` imports it).
- **No production serving path.** The client uses a relative `/api` base, which only works through the Vite
  dev proxy (`client/vite.config.ts:6-13`). There is no server-side static hosting and no Dockerfile for the
  app itself.
- **Default credentials:** Neo4j `neo4j/password` in both compose and config defaults
  (`docker-compose.yml`, `config/index.ts:12-16`).

## 2. Server module map

```mermaid
flowchart TB
  app[app.ts] --> routes[api/routes/*]
  routes --> ctrl[api/controllers/*]
  ctrl --> jobs[jobs/indexRepoJob.ts]
  ctrl --> rag[services/rag/*]
  ctrl --> neo[services/neo4j/*]
  ctrl --> mongo[services/mongo/models/*]
  jobs --> pipe[pipelines/ingestion/pipeline.ts]
  pipe --> clone[ingestion/cloneRepo.ts]
  pipe --> detect[ingestion/detectLanguages.ts]
  pipe --> parser[ast-parser/parser.ts]
  pipe --> chunk[chunker/*]
  pipe --> embed[embedder/embedChunks.ts]
  pipe --> gb["graph-builder/*"]
  embed --> llm[services/llm/provider.ts]
  rag --> llm
  rag --> mongo
  rag --> neo
  gb --> neo
  pipe --> mongo
```

| Layer | Files | Responsibility | Coupling notes |
|---|---|---|---|
| HTTP | `app.ts`, `api/routes/*`, `api/middleware/*` | Routing, Zod validation, API-key gate, error mapping | Clean and thin |
| Controllers | `api/controllers/*` | Orchestration; **Cypher inline in controllers** (`searchController.ts:14-19, 73-78`; `graphController.ts:45-51`) | Data access leaks into controllers; `services/neo4j/queries.ts` is used only partly |
| Jobs | `jobs/queue.ts`, `jobs/indexRepoJob.ts` | Bull queue, retries | Side-effect registration on import |
| Pipelines | `pipelines/*` | Clone → detect → parse → chunk → embed → store → graph | `pipeline.ts` is a linear script; each stage takes in-memory arrays of the **whole repo** |
| Services | `services/{mongo,neo4j,llm,rag,github}` | Persistence, LLM, retrieval | `services/github/api.ts` is unused |
| Config | `config/*` | dotenv from repo root, client singletons created at import time | Import-time side effects make tests hard (`config/llm.ts`, `config/neo4j.ts`) |

## 3. Data model

### 3.1 MongoDB (`services/mongo/models/*`)

```mermaid
erDiagram
  REPO ||--o{ CHUNK : "repoId (no cascade)"
  REPO ||--o{ INDEXJOB : "repoId (no cascade)"
  REPO ||--o{ CONVERSATION : "repoId (no cascade)"
  CONVERSATION ||--|{ MESSAGE : embeds
  MESSAGE }o--o{ CHUNK : "sources.chunkId (dangling after reindex)"
  REPO { string githubUrl UK
         string status "pending|indexing|ready|failed"
         int totalFiles
         int totalChunks }
  CHUNK { ObjectId repoId
          string filePath
          int startLine
          int endLine
          string content "required — empty file fails insertMany"
          float[] embedding "~768 floats, no vector index"
          object metadata "per-file arrays copied into every chunk" }
  INDEXJOB { string status
             int progress
             object stages }
```

- **No uniqueness on `(repoId, filePath, startLine, endLine)`.** This is what allows the reindex duplication.
- **No cascade on delete.**
- Each chunk carries a 768-float embedding as a BSON array: about 6 KB per chunk (768 × 8-byte doubles)
  before content. Measured collection stats: 14,331 chunks, 166 MB, **≈ 12 KB per chunk on average**
  **[Measured]** (evidence README, nest run).

### 3.2 Neo4j (`pipelines/graph-builder/buildCallGraph.ts`)

| Node label | Identity used by MERGE | Properties |
|---|---|---|
| `File` | `(path, repoId)` | language, totalLines |
| `Function` | `(name, filePath, repoId)` — **methods of different classes in one file collide** | startLine, endLine, signature, isMethod |
| `Class` | `(name, filePath, repoId)` | startLine, endLine, isInterface |
| `Import` | `(source, importedName, filePath, repoId)` — one node **per import binding per file** | isDefault |

| Relationship | Written by | Real-world yield (measured) |
|---|---|---|
| `CONTAINS` File→Function/Class | `buildCallGraph.ts:89,100` | ky 310, cobra 603 |
| `IMPORTS` File→Import | `:120` | ky 228, cobra 192 |
| `RESOLVES_TO` Import→File | `:134` | **ky 0, cobra 0** |
| `CALLS` Function→Function | `:152` | ky 132, cobra 1,593 |
| `EXTENDS` / `IMPLEMENTS` Class→Class | `:166, :176` | ky 8 / 0 |
| `DEFINES`, `DEPENDS_ON`, `Variable` | — (documented in `schema.ts`, never written) | 0 |

Measured counts are from `evidence/raw/e2e-results.jsonl`.

There is no module-level `File → File` dependency edge. A module dependency only exists as the two-hop path
`File-[:IMPORTS]->Import-[:RESOLVES_TO]->File`, which is **almost never complete** (01 §4.3).

## 4. Request flows

### 4.1 Chat

```mermaid
flowchart LR
  Q[question] --> E1[embed question]
  E1 --> V["vector scan<br/>(all chunks, $reduce)<br/>topK 10, minScore 0.5"]
  Q --> K["regex keyword scan<br/>first 60 matches"]
  V & K --> MRG["mergeResults<br/>0.65·cos + 0.35·kw<br/>top 20"]
  MRG --> CTX["codeContext =<br/>5 × snippet[0:500]"]
  MRG --> SYM["target symbol =<br/>regex on question or top chunk"]
  SYM --> GC["callers/callees by name<br/>(1–2 hops)"]
  GC -->|empty| ARCH["whole-repo file→symbols dump"]
  CTX & GC & ARCH --> P["prompt: system + last 9 msgs + question + contexts"]
  P --> LLM["chatCompletion (non-streaming)"]
```

### 4.2 Graph view

`GET /api/graph/repo` → `MATCH (n {repoId}) RETURN n LIMIT 500` and
`MATCH (a {repoId})-[r]->(b {repoId}) RETURN r LIMIT 2000`. The two queries are independent, so edges
reference nodes that were not returned. The client builds a vis-network `DataSet` and runs barnesHut physics
on the main thread.

## 5. Client architecture

```mermaid
flowchart TB
  App[App.tsx<br/>activeView, activeRepoId, repoVersion] --> Layout[AppLayout]
  Layout --> Sidebar & Header
  Header --> RepoSwitcher[RepoSwitcher<br/>polls /repos every 2.5 s]
  App -->|no repo| Landing[LandingHero + RepoForm<br/>polls /repos/:id every 2 s]
  App -->|view=chat, always mounted| Chat[ChatPanel → ChatMessage → SourceCitation]
  App -->|view=search| Search[SearchBar → CodeViewer]
  App -->|view=graph| Graph["GraphView (vis-network)"]
  App -->|view=settings| Repos[RepoManager<br/>own poller]
```

- State is local `useState` passed through props. The repo list is fetched independently by three
  components, and up to three pollers can run at once.
- `repoVersion` is used both as a React `key` (forcing remounts) and as a refresh signal. Combined with
  pollers that are never cleared, this leaves orphaned intervals behind.

## 6. Cross-cutting concerns

| Concern | Current state |
|---|---|
| Logging | `console.*` wrapper with JSON metadata (`utils/logger.ts`) plus `morgan("dev")`. No request IDs, no levels by environment |
| Observability | None (no metrics, tracing or health detail beyond a static `/api/health`) |
| Configuration | dotenv at the repo root (`config/index.ts:4`). Defaults silently point at localhost services. **A host `mongod` on 127.0.0.1:27017 silently shadows the compose MongoDB** (observed during this audit) **[Measured]** |
| Error handling | `AppError` → status code. Unknown errors → 500 with a generic message. Graph-context failures are swallowed into empty strings (`graphContext.ts:50-52, 68-70, 86-88`) |
| Concurrency | Bull default concurrency 1 per process. No idempotency key per repo |
| Memory | Whole-repo content, chunks and embeddings held in memory during indexing (01 I-7) |
| Testability | Import-time singletons (OpenAI client, Neo4j driver, Bull queue) and no dependency injection |
