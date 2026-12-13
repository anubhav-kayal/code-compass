# 09 — Prioritisation Matrix

> Scores: **Impact** is the value toward the direction in [06](06-product-direction.md). **Effort** is S
> (≤ 2 days), M (≤ 1 week), L (≤ 3 weeks) or XL (> 3 weeks), for one developer. **Risk** is delivery or
> product risk. **Adoption** is the effect on whether new users try and keep the tool. Tickets are in
> [16](16-backlog.md).

## 1. Priority levels

| Level | Meaning |
|---|---|
| **P0** | Must fix immediately: legal, safety or trust blockers |
| **P1** | Required for a credible product: v0.1 cannot ship without it |
| **P2** | High-value differentiation, right after v0.1 |
| **P3** | Useful enhancement |
| **P4** | Experimental or future |

## 2. Matrix

| # | Item | Pri. | Impact | Effort | Risk | Adoption | Notes / source |
|---|---|---|---|---|---|---|---|
| 1 | Add LICENSE (MIT or Apache-2.0) | **P0** | High | S | None | Blocking: without it nobody may legally use the code | 05 TD-16 |
| 2 | README truth pass: remove the claims about Atlas Vector Search, BM25, Zustand, SSE and missing node types | **P0** | High | S | None | Trust | 01 §3, 05 TD-17 |
| 3 | v0 safety patch (bind to localhost, drop `VITE_API_KEY`, strip ambient git credentials, bind DB ports) **only if v0 keeps running anywhere**. *Dropped: no users (17 D-2)* | — | Med | S | Low | — | 05 §5 |
| 4 | Tag `v0-rag`; remove server/client/compose from main | **P0** | High | S | Low (no users) | Clarity | 06 §3, 07 §8 |
| 5 | Monorepo skeleton: workspaces, TS strict, lint, test runner, CI, lockfile | **P1** | High | S | None | Contributor trust | 12 |
| 6 | Fixture corpus plus ground-truth harness in CI (promoted from `evidence/scripts`) | **P1** | High | M | Low | Enables the published accuracy claim | 13 |
| 7 | `core`: snapshot source (git ls-tree/cat-file, working tree), file filters (gitignore, binary, size, generated, `._*`) | **P1** | High | M | Low | — | 07 §2, 05 TD-8 |
| 8 | `lang-js`: oxc extractor plus resolver, workspaces, type-only and dynamic flags | **P1** | High | M | Low (spike: 1.0/1.0) | Core value | 08 §4.1 |
| 9 | Barrel re-export tracing (JS and Python) | **P1** | High | M | Med | Without it the results are noise | 08 §4.3 |
| 10 | `lang-python`: tree-sitter extractor plus package-root resolver | **P1** | High | L | **Med–High** (layouts vary) | Doubles the audience; the differentiator | 08 §4.2 |
| 11 | Fact cache (SQLite) and worker pool | **P1** | Med | M | Low | Warm runs under 10 s | 11 |
| 12 | Analyses: edge delta, new cycles (Tarjan), external package delta, fan-in of touched modules | **P1** | High | M | Low | The killer feature | 10 |
| 13 | Inferred layering from the merge-base folder graph, plus violations | **P1** | High | M | **Med** (noise) | Zero-config "aha" moment | 10 §3 |
| 14 | `diff` and `check` commands; terminal/json/md output; exit codes | **P1** | High | M | Low | — | 12 §2 |
| 15 | GitHub Action: one upserted comment, quiet when clean, `fetch-depth` guidance | **P1** | High | M | Med (permissions on fork PRs) | The distribution channel | 10 §5, 12 §4 |
| 16 | Data-only `compass.json` rules (forbidden, allowed, layers), JSON Schema, `init` writes inferred rules | **P1** | High | M | Low | Takes users from inferred rules to explicit ones | 12 §3 |
| 17 | Baseline file (accept existing violations) | **P1** | High | S | Low | Lets teams adopt on legacy repos | 10 §4 |
| 18 | Published accuracy table in the README, regenerated per release | **P1** | High | S | Low | Unique trust signal | 13, 14 |
| 19 | "Likely affected tests" (reverse reachability to test files) | **P2** | High | M | **High** (Python fixtures, dynamic) | Labelled "likely" until benchmarked | 10 §3 |
| 20 | Single-file HTML report (Diff, Map, DSM) | **P2** | High | L | Low | Shareable artefact; CI upload | 19 |
| 21 | `serve` viewer (Map, Diff, Impact, DSM, Rules) | **P2** | Med | L | Low | Exploration; demo GIFs | 19 |
| 22 | `impact <path|symbol>` command | **P2** | Med | S | Low | — | 12 §2 |
| 23 | SARIF output (GitHub code scanning annotations) | **P2** | Med | S | Low | Native GitHub UI | 12 §2 |
| 24 | `hotspots` report (churn × fan-in × size), one-off | **P3** | Med | S | Low | First-run "insight" | 06 §1 D |
| 25 | `mcp` read-only server over the index | **P3** | Med | S | Low | Rides the agent trend without depending on it | 06 §1 B |
| 26 | Go plugin via `go list -json` | **P3** | Med | M | Low | Third ecosystem | 06 §5 |
| 27 | Framework entry-point detectors (Next.js, FastAPI, Django, Nest modules) | **P3** | Med | M per framework | Low | Good first contributions | 08 §7 |
| 28 | GitLab CI / generic CI markdown output | **P3** | Med | S | Low | — | 12 |
| 29 | Symbol-level "inferred" call edges in the viewer | **P4** | Low–Med | L | High (precision) | Only with measured precision | 08 §2 |
| 30 | Change coupling from git history (co-change) | **P4** | Med | M | Med | Research-backed but noisy | 03 §9 |
| 31 | Additional languages (Java/Kotlin, Rust, C#) | **P4** | Med | L each | Med | Contributor-driven | 08 §7 |
| 32 | LLM summary of a structural diff (opt-in, local model) | **P4** | Low | S | Med (trust) | Only after the deterministic output is trusted | 06 §4 |

## 3. Visual: impact vs. effort

```mermaid
quadrantChart
  title Impact vs effort (P0–P2 items)
  x-axis Low effort --> High effort
  y-axis Low impact --> High impact
  quadrant-1 Plan carefully
  quadrant-2 Do first
  quadrant-3 Fill-ins
  quadrant-4 Avoid for now
  LICENSE and README: [0.05, 0.85]
  Tag v0 and remove stack: [0.1, 0.75]
  JS engine on oxc: [0.4, 0.92]
  Barrel tracing: [0.45, 0.85]
  Python engine: [0.7, 0.9]
  diff analyses: [0.42, 0.95]
  Inferred layering: [0.48, 0.8]
  Action: [0.45, 0.88]
  Baseline: [0.15, 0.7]
  Affected tests: [0.5, 0.7]
  HTML report: [0.65, 0.65]
  serve viewer: [0.75, 0.5]
  SARIF: [0.15, 0.45]
```

## 4. What to remove, simplify and postpone

| Remove now | Why |
|---|---|
| RAG chat, embeddings, Ollama/OpenAI integration | Commoditised, inaccurate (01 R-1/R-2), not the direction |
| Neo4j, MongoDB, Redis/Bull, docker-compose | Unnecessary for a local deterministic engine (07 §6) |
| Server-side cloning of GitHub URLs, webhooks | The user's own checkout is the input; removes SSRF and credential classes (05) |
| Regex parser, chunker, call-graph builder | Replaced by the engine (08) |
| `vis-network` graph view | Replaced by the folder-collapsed map (19) |
| Unused deps (`tree-sitter@0.21`, `uuid`, `morgan-body`) and dead code | 05 TD-20 |

| Simplify | How |
|---|---|
| Multi-surface UI | One JSON contract feeds CLI, comment, HTML report and viewer (07 §5) |
| 21 "detected" languages | Support two well (JS/TS, Python), then add one at a time with gates |
| Configuration | Zero config; one data-only file when needed |

| Postpone (deliberately) | Until |
|---|---|
| Call-level graph, symbol impact | Measured precision ≥ 0.9 on a labelled sample |
| Hosted service, accounts, SSO | Clear evidence of team demand (17) |
| LLM features | The deterministic output is trusted and adopted |
| More languages | JS/TS and Python meet the v1.0 gates |
