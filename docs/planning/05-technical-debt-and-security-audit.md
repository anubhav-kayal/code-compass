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
- **ReDoS:** none was found in review, and the patterns are anchored and mostly linear **[Hypothesis — add a
  fuzz test with long adversarial lines]**.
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
