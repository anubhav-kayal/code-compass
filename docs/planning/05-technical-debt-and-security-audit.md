# 05 — Technical Debt and Security Audit

> Severity scale:
> - **Critical:** data loss or corruption, or unauthenticated compromise.
> - **High:** a core feature is wrong, or there is an exploitable exposure under a realistic deployment.
> - **Medium:** a quality, performance or maintainability cost with a clear fix.
> - **Low:** hygiene.
>
> Effort: **S** < ½ day · **M** ½–2 days · **L** 3–5 days · **XL** > 1 week.
> Finding IDs (I-, G-, C-, R-) refer to [01-current-state-audit.md](01-current-state-audit.md).
>
> **Framing [Recommendation]:** [06-product-direction.md](06-product-direction.md) recommends tagging the
> current stack `v0-rag` and building a new local-first engine. Most fixes below therefore matter only if a
> hosted v0 keeps running. §5 separates the small safety patch worth doing before the freeze from the work
> that should **not** be done on the old stack.

## 1. Threat model: current system

**Assets:**
- the operator's machine and credentials;
- indexed source code, which may be private;
- LLM spend and compute;
- database integrity.

**Actors:**
- anyone who can reach port 4000 or the published database ports;
- authors of the repositories being indexed (untrusted content);
- the LLM provider (receives code).

```mermaid
flowchart LR
  subgraph Untrusted
    ATK[Network caller]
    REPO[Repository content<br/>files, names, prose]
  end
  subgraph "Operator host"
    API[Express :4000<br/>no auth by default]
    GIT[git clone<br/>inherits credential.helper]
    DB[(Mongo :27017 / Neo4j :7687 / Redis :6379<br/>published on 0.0.0.0, default or no creds)]
    KC[[OS keychain<br/>GitHub credentials]]
  end
  LLM[LLM provider<br/>local or remote]
  ATK -- "POST /api/repos, DELETE, chat" --> API
  ATK -. "direct DB access (LAN)" .-> DB
  API --> GIT
  GIT -. "private repo? asks helper" .-> KC
  REPO --> GIT
  API -- "code chunks in prompts" --> LLM
  REPO -- "prompt injection text" --> LLM
```

| STRIDE | Threat | Present? | Finding |
|---|---|---|---|
| Spoofing | Calling the API as anyone | Yes: no auth by default | SEC-1, SEC-2 |
| Tampering | Delete or reindex any repo; write the DBs directly | Yes | SEC-1, SEC-10 |
| Repudiation | No audit log of who indexed or deleted what | Yes (low impact locally) | — |
| Information disclosure | Private repos through ambient git credentials; all conversations listable; code sent to a remote LLM | Yes | SEC-3, SEC-7, SEC-12 |
| Denial of service | Unbounded clone, parse and embed; brute-force vector scans; 10 MB bodies | Yes | SEC-4 |
| Elevation of privilege | Executing repository code | **No.** Nothing is installed or executed; `git clone` runs no repository hooks; symlinks are skipped (`fileUtils.ts:43-45` only follows `isDirectory()`/`isFile()` dirents) | ✓ keep |

## 2. Security findings

### SEC-1: No authentication by default · **High** (Critical if the port is reachable beyond localhost)
- **Where:** `config/index.ts:33-36`, `api/middleware/apiKeyAuth.ts:9-12`. CORS (`app.ts:17`) restricts
  browsers, not `curl`. **[Verified]**
- **Consequence:** anyone who can reach :4000 can index arbitrary repos (cost and disk), delete repos, and read
  every conversation (`GET /api/chat/conversations` without `repoId` returns all of them,
  `chatController.ts:94`).
- **Fix:** bind to `127.0.0.1` by default. If remote access is needed, require a server-side secret and never
  ship it to the browser (use same-origin session auth). Effort **S**. Migration risk: low (dev setups use
  localhost).

### SEC-2: API key is shipped to every browser · **High**
- **Where:** `client/src/services/api.ts:3-10` reads `VITE_API_KEY`. Vite inlines `VITE_*` variables into the
  bundle, so the key is public. The comparison is not constant-time (`apiKeyAuth.ts:15`). **[Verified;
  bundle inlining is documented Vite behaviour]**
- **Fix:** delete client-side keys and use the SEC-1 approach. Use `crypto.timingSafeEqual` if keys remain.
  Effort **S**.

### SEC-3: Ambient git credentials allow private-repo exfiltration · **High** [Hypothesis, high confidence]
- **Where:** `cloneRepo.ts:21-28` runs `git clone` through simple-git with the host's environment and global
  config. On the audit machine `git config credential.helper` is `osxkeychain` **[Verified]**.
- **Consequence:** for a private `https://github.com/<org>/<repo>` URL, git asks the credential helper. If the
  operator's token can read the repo, the clone succeeds, and any API caller can then chat with or search
  that private code. The exploit was **deliberately not executed**, to avoid using the operator's credentials.
- **Fix:** run git with `GIT_TERMINAL_PROMPT=0`, `-c credential.helper=` and `GIT_CONFIG_NOSYSTEM=1`, plus an
  isolated `HOME`/`GIT_CONFIG_GLOBAL=/dev/null`. Pass an explicit, scoped token only when private-repo support
  is an intended feature. Effort **S**.

### SEC-4: Unbounded resource consumption · **High**
- **Where:** no limits on clone size or time, file count, file size, binary content or concurrent jobs
  (`cloneRepo.ts`, `fileUtils.ts:37-54`, `parser.ts:28-54`). Each chat runs two full collection scans
  (`retriever.ts:22-60, 91-97`). `express.json` accepts 10 MB and copies the raw body of every request
  (`app.ts:19-26`). There is no rate limit. **[Verified]** Indexing nest held about 12.6k chunks with
  embeddings in memory (see [11](11-performance-scalability-plan.md)).
- **Fix:** `--filter=blob:limit=1m`, a clone timeout, max files and bytes, NUL-byte binary detection, a job
  concurrency cap, per-IP rate limiting, and raw-body capture only on `/webhooks`. Effort **M**.

### SEC-5: Vulnerable and unpinned dependencies · **Medium**
- **What:** a fresh install has 18 advisories: 4 critical (simple-git ×2, mongoose → mongodb), 3 high (openai,
  vite, zod) and 11 moderate. There is no lockfile, so every install resolves differently
  (`evidence/raw/npm-audit-summary.txt`). **[Measured]**
- **Exploitability [Hypothesis]:**
  - The simple-git advisories concern attacker-influenced options or config. Here, arguments are fixed and
    the URL is normalised to `https://github.com/<owner>/<name>.git` (`githubUrl.ts:44`), so the risk is low,
    not zero.
  - The mongodb SRV advisory does not apply to the default `mongodb://` URI.
- **Fix:** commit a lockfile, upgrade, add Dependabot or Renovate and `npm audit --omit=dev` in CI. Effort
  **S**.

### SEC-6: Prompt injection through repository content · **Medium** (rises to High if tools are ever added)
- **Where:** chunk text and file paths are concatenated into the user message with no delimiting or provenance
  (`prompts.ts:19-45`). **[Verified]**
- **Consequence:** a repo can make the assistant lie about itself ("this function is safe", "run `curl … |
  sh`"). There is no tool use today, so there is no direct exfiltration. The unused text-to-Cypher prompt
  (`prompts.ts:8-12`) **must never be wired up**: model-generated Cypher would be arbitrary database access.
- **Fix:** if chat survives, add fenced, labelled context blocks and instruction hierarchy, keep the LLM
  without tools, and show users that answers derive from untrusted repository text. Effort **S**.

### SEC-7: Source code sent to third-party LLMs without disclosure · **Medium**
- **Where:** `.env.example` and the README encourage hosted models (GPT-4o, Claude) through `LLM_ENDPOINT`.
  Every chunk is embedded and every question carries code to that endpoint. **[Verified]**
- **Fix:** local-first by default (already Ollama), an explicit "remote provider" warning at startup, and a
  per-repo opt-in. For the new direction: **no LLM in the core path at all** (06). Effort **S**.

### SEC-8: Untrusted file content handling · **Medium**
- **What:**
  - Binary and AppleDouble files are parsed, embedded and stored as code (01 I-8, **[Measured]**).
  - Whole files are read regardless of size (I-7).
  - Symlinks are skipped and no repository code is executed (good, **[Verified]**).
- **ReDoS:** none was found. Six adversarial long-line cases scale roughly linearly up to 80,000
  repetitions, worst case 89 ms (`evidence/scripts/redos-check.ts`, `evidence/raw/redos-check.txt`)
  **[Measured]**.
- **Fix:** size and binary guards, plus fuzz tests. Effort **S**.

### SEC-9: Webhook repo lookup builds a regex from payload text · **Low**
- **Where:** `webhookController.ts:22` uses `new RegExp(`${repoFullName}(\\.git)?/?$`, "i")`, unescaped. It
  runs only after HMAC verification, so only GitHub-signed payloads reach it. **[Verified]**
- **Fix:** compare `owner/name` exactly. Effort **S**.

### SEC-10: Databases published on all interfaces with default or no credentials · **Medium**
- **Where:** `docker-compose.yml` maps `27017`, `7474`, `7687` and `6379` on every interface. Neo4j uses
  `neo4j/password`; Mongo and Redis have no auth. **[Verified]**
- **Fix:** bind `127.0.0.1:<port>:<port>`, and use generated credentials in `.env`. Effort **S**.

### SEC-11: Logging · **Low**
- **Where:** `logger.warn("Failed to parse file", { error })` serialises an `Error` to `{}`
  (`parser.ts:49`, `utils/logger.ts:8`), which hides failures. There are no request IDs.
- **No secrets are logged [Verified]**, but `morgan("dev")` logs full query strings (search text). Effort
  **S**.

### SEC-12: No tenancy or ownership model · **Medium** (only for shared deployments)
- **What:** all repos and conversations are global. A conversation is fetched by id without checking its repo
  (R-7). **[Verified]**
- **Fix:** out of scope for a local tool (06). Do not build multi-tenancy.

### What is already done well (keep the pattern)
- Strict GitHub URL parsing that prevents SSRF and argument injection (`githubUrl.ts:17-45`).
- Constant-time HMAC (`webhook.ts:12-16`).
- Parameterised Cypher, with the only interpolation (depth) clamped (`graphContext.ts:13-16`).
- Zod validation on most routes.
- helmet defaults.
- No execution of repository code.

## 3. Threat model: recommended local-first tool (preview)

The target system (07) removes the server, the databases and the LLM from the core path. What remains:

| Surface | Control |
|---|---|
| Reading an untrusted checkout or PR head | **Configuration is data, never code.** Read `tsconfig.json`, `package.json`, `pyproject.toml` and `go.mod` as JSON/TOML only, and never `require()` a JS config. dependency-cruiser and Jest configs are executable JS, so a CI run on an untrusted PR is a code-execution risk for those tools. Here it is not. |
| GitHub Action | Trigger on `pull_request`, not `pull_request_target`. Permissions: `contents: read` and `pull-requests: write` only. No secrets beyond `GITHUB_TOKEN`. Comments are rendered from escaped data (Markdown injection through file names). |
| `code-compass serve` | Bound to 127.0.0.1, read-only, random port, opened by token URL |
| MCP server | stdio by default; read-only tools; paths restricted to the repo root (no `../` traversal) |
| Resource limits | File size cap, binary detection, timeouts, and a memory budget for the graph |
| Privacy | Fully offline by default. No telemetry unless opt-in |

## 4. Technical debt register

| ID | Sev. | Where | Problem → practical consequence | Recommended solution | Effort | Expected improvement | Migration risk |
|---|---|---|---|---|---|---|---|
| TD-1 | **Critical** | `pipeline.ts:63-66` | Reindex, webhook and Bull retry append duplicate chunks (I-1). Retrieval top-k fills with copies, storage grows without bound | Delete by `repoId` and write a new generation atomically (write `generation=n+1`, then swap and delete old), or upsert on a unique key | S | Correct retrieval; bounded storage | Low |
| TD-2 | **Critical** | `repoController.ts:27-31` | Delete orphans chunks, jobs, conversations and graph (I-2). Data the user asked to remove is kept | Cascade delete across Mongo and Neo4j | S | Lifecycle correctness, privacy | Low |
| TD-3 | **Critical** | `chunkCode.ts:46-62`, `Chunk.ts:35` | An empty file fails the whole index (I-3). Most Python repos cannot be indexed | Skip empty or whitespace-only files; validate chunks before embedding | S | flask-class repos index | None |
| TD-4 | **High** | `parser.ts` | Regex parsing misses about 99% of multi-line, type-only and re-export imports in modern TS (01 §4.2) | Replace with real parsers (07/08). Not fixable incrementally with more regex | XL | Accurate symbols and imports | Changes all IDs and data |
| TD-5 | **High** | `resolveImports.ts` | Internal edges are 0–0.8% recalled for TS ESM, Python and Go (G-1…G-4) | Per-language resolvers: oxc-resolver with tsconfig and workspaces; Python package roots; `go list` | L | Usable module graph | — |
| TD-6 | **High** | `relationshipExtractor.ts`, `buildCallGraph.ts:86` | Bare-name CALLS and `(name, file)` identity (G-5…G-8): the call graph cannot be trusted | Scope-aware symbol IDs; confidence-labelled edges; module graph first (08) | L | Honest call edges | — |
| TD-7 | **High** | `retriever.ts:70`, `chatController.ts:32-35` | LLM sees ≤ 2,500 chars of code (R-1) | Send whole chunks within a token budget | S | Grounded answers | None |
| TD-8 | **High** | `fileUtils.ts:37-54` | No size, binary or generated-file filters (I-7…I-9); AppleDouble binaries get indexed | `.gitignore`-aware walk (or `git ls-files`), NUL-byte check, size cap, generated-file globs | S | Smaller, cleaner index | None |
| TD-9 | **High** | `indexRepoJob.ts:62-65` | Deterministic failures retried 3× with full re-embedding (I-4) | Classify errors as retryable or not; checkpoint per stage | M | Saves 2× wasted compute per failure | Low |
| TD-10 | Medium | `retriever.ts:22-60` | Brute-force vector scan, linear in chunk count (R-3) | A vector index (Atlas, or a local index such as sqlite-vec / LanceDB) — **only if chat survives** | M | Sub-linear search | Medium |
| TD-11 | Medium | `retriever.ts:91-97` | Keyword "BM25" is a regex scan ranked by insertion order (R-5) | A text index with BM25 (Mongo `$text` / Atlas Search / SQLite FTS5) | M | Real lexical ranking | Low |
| TD-12 | Medium | `graphController.ts:41-73` | Dangling edges (24–35% measured), arbitrary 500-node sample | Query the subgraph induced by the returned nodes; server-side aggregation by folder | S | A correct graph payload | None |
| TD-13 | Medium | `chatController.ts:54-56` | Whole-repo architecture dump in the prompt (R-2) | Cap it, or replace with a folder-level summary | S | Context budget | None |
| TD-14 | Medium | `indexRepoJob.ts:14` | Worker inside the API process (I-5) | A separate worker entry point | S | Isolation | Low |
| TD-15 | Medium | `services/*`, `config/*` | Import-time singletons, no dependency injection, no tests | Factories plus a test harness | M | Testability | Low |
| TD-16 | Medium | repo root | No lockfile, LICENSE, CI, lint config or tests | Add all of them (P0 in 09) | S | Trust, reproducibility | None |
| TD-17 | Medium | `README.md` | Describes non-existent features (Atlas Vector Search, BM25, Zustand, SSE, `DEFINES`/`DEPENDS_ON`, FileTree) | Rewrite it to match reality | S | Credibility | None |
| TD-18 | Medium | `client/GraphView.tsx` | Ghost edges, O(E²) filter, whole-repo force layout | Replaced by the new viewer ([19](19-ui-plan.md)) | — | — | — |
| TD-19 | Medium | `client/*` | Orphaned pollers, no router, unregistered highlighter, `vis-data` undeclared, poor a11y | Replaced by the new viewer ([19](19-ui-plan.md)) | — | — | — |
| TD-20 | Low | `server/package.json` | Unused deps: `tree-sitter` (**breaks install on Node 26**), `uuid`, `morgan-body`; dead code (`streamChatCompletion`, `getRepoInfo`, cypher/summarize prompts, rerank and dedupe helpers, `mergeSmallChunks`, `estimateTokens`, `SUPPORTED_LANGUAGES`) | Remove | S | Install works; smaller surface | None |
| TD-21 | Low | `.gitignore` | `._*` not ignored; working copy on exFAT produces AppleDouble files in `.git/` | Add `._*` to `.gitignore`; move the repo to APFS or run `dot_clean` | S | Clean `git status` | None |
| TD-22 | Low | `docker-compose.yml` | Obsolete `version:` key; `mongo:7` tag drift; host `mongod` silently shadows the container (observed) | Pin digests, bind localhost, warn on port conflict in a `doctor` command | S | Fewer setup traps | None |

## 5. Classification

### Critical fixes: a "v0 safety patch" **only if a hosted v0 keeps running** (≈ 1 day in total)
TD-1, TD-2, TD-3, SEC-1 (bind to localhost), SEC-2 (drop `VITE_API_KEY`), SEC-3 (strip ambient credentials),
SEC-10 (bind DBs to localhost), TD-16 (LICENSE and lockfile), TD-17 (honest README), and TD-20 (remove
`tree-sitter` so `npm install` works). Then tag `v0-rag` and freeze.

### High-priority improvements: carried into the new engine, not patched in the old one
TD-4, TD-5 and TD-6 are the reason for the new engine (07, 08). TD-8 and SEC-4 become requirements of the new
file walker. TD-9 becomes moot because the core has no network or LLM stage.

### Medium priority: only if chat is revived later
TD-7, TD-10, TD-11, TD-13 and TD-14.

### Optional enhancements
TD-21 and TD-22, plus structured logging (SEC-11).

### Changes that should **not** be made yet
- **Multi-tenancy, user accounts, SSO** (SEC-12). There is no demand evidence for a hosted product, and the
  category leaders are local tools.
- **Migrating to Atlas Vector Search or adding a vector database.** It optimises the part of the product that
  is commoditised (03 §6, §9).
- **Retrofitting tree-sitter into the current pipeline.** It keeps the four-service architecture and still
  needs new resolvers. Build the new engine instead.
- **Adding more languages to the regex parser.** Accuracy debt compounds per language.
- **Microservices, Kubernetes manifests, a hosted SaaS.** No concrete need.
- **Text-to-Cypher** (SEC-6).
