# 02 — Product Usefulness and Positioning Assessment

> This assesses Code Compass **as a product**, using the evidence in [01](01-current-state-audit.md) (what it
> does) and [03](03-competitive-research.md) (what else exists). Judgements are labelled **[Judgement]** and
> rest on cited evidence. Nothing here is user-interview data. No interviews will be run (17 D-12); demand
> evidence comes from public behaviour instead (18 §4), which carries its own risk (17 R-13).

## 1. The 14 questions, answered plainly

| # | Question | Answer |
|---|---|---|
| 1 | What specific problem does it solve? | "I want to understand an unfamiliar public GitHub repository by asking questions." Secondary: search it and look at its call graph. |
| 2 | Who has this problem? | New joiners, OSS contributors, reviewers, and consultants evaluating a codebase. |
| 3 | How often? | **Episodic.** Mostly in the first days with a repo, then rarely. It is not a daily-loop problem. |
| 4 | How painful? | Real but moderate. It costs hours to days of reading, and it is already partly relieved by IDE navigation, grep and AI assistants. |
| 5 | How is it solved today? | Opening the repo in an editor with an AI assistant (Cursor, Claude Code, Copilot) that can grep and read files. DeepWiki or Code Wiki for public repos, free. GitDiagram for a picture. Asking a teammate. |
| 6 | Why would someone install Code Compass? | Today there is no compelling reason. It requires Docker plus Mongo, Neo4j, Redis and an LLM, accepts only public GitHub URLs, and its answers use 5 × 500 characters of code (01 R-1). DeepWiki gives a better answer for the same public repo with zero setup. |
| 7 | Why keep using it after session one? | It has nothing recurring: no CI hook, no change awareness, no notifications. Re-indexing duplicates data (01 I-1). |
| 8 | Recurring problem or one-time visualisation? | One-time. The graph view renders a random 500-node sample with dangling edges (01 §4.6), so it is not even reliable as a one-time picture. |
| 9 | Individuals, teams, or both? | Individuals, in a session. No team workflow (no PR, CI or sharing). |
| 10 | Would a developer recommend it? | Not in its current form [Judgement]. Install fails on current Node (01 §1.1), Python repos with an empty `__init__.py` fail to index (I-3), and modern TS repos produce an almost edge-less graph (G-1). |
| 11 | Enough value to justify another tool? | No. Its value is a subset of what an AI coding assistant already does in the developer's editor. |
| 12 | Can an AI coding assistant replicate it? | **Yes, mostly.** Claude Code or Cursor can grep, read and summarise the same repo with more context than Code Compass sends to its LLM. Continue even deprecated its own `@Codebase` RAG in favour of agent tools ([docs](https://docs.continue.dev/reference/deprecated-codebase)). |
| 13 | What would make it hard to replace? | Something an assistant cannot cheaply recompute on every prompt: **a whole-repo, cross-commit structural model that is correct** (resolved imports, cycles, layer boundaries), delivered where decisions are made (the PR) and **deterministic**, so it can gate CI. An LLM reading files per prompt cannot reliably answer "did this PR introduce a new dependency from `api/` to `db/` or a new cycle?" across 2,000 files. |
| 14 | What blocks adoption today? | Setup weight (5 processes), public-GitHub-only input, inaccurate engine, broken lifecycle, no license, no tests, no CI, and a README that claims features that do not exist. |

## 2. Is the current direction correct?

**No [Judgement, evidence-based].** The current positioning ("chat with GitHub repositories using Code RAG
and GraphRAG") is:

1. **In a saturated, free category.** DeepWiki and Code Wiki are free, DeepWiki-Open has ~18.6k★ and
   GitDiagram ~19.6k★. Code Compass enters it with heavier setup and lower answer quality.
2. **Built on the wrong strength.** Its unique asset was meant to be the graph, but measured internal-edge
   recall is 0% for TS-ESM, Python and Go fixtures (01 §4.2). The RAG side does not use the graph in any
   way an LLM could not replace.
3. **Not recurring.** It has no hook into a workflow that repeats every day or every PR.
4. **Hard to trust.** The README overstates the implementation (01 §3), and the product's value proposition
   is accuracy.

## 3. What a durable product needs, given the evidence

| Property | Why it matters | Current state |
|---|---|---|
| **Recurring trigger** | Retention comes from a loop: every PR, every CI run | None |
| **Deterministic, verifiable output** | It can gate CI, and users can check it (file:line evidence) | LLM prose |
| **Correctness users can measure** | The leaders' top issues are resolution correctness (03 §2) | Not measured; measured now at 0–92% recall |
| **Zero-setup local install** | Category norm (Repomix, codebase-memory, code-review-graph) | 5 processes |
| **Works on private code without sending it anywhere** | Teams will not upload private repos to a hobby tool | Public GitHub only; remote LLMs encouraged |
| **Hard for a prompt to replicate** | Avoids commoditisation by AI assistants | Easily replicated |

## 4. Reframing the problem

The underlying need, "help me understand a codebase", is real but episodic and well served. A sharper,
recurring problem sits next to it:

> **"Every pull request silently changes the structure of the codebase: new dependencies, new cycles, layers
> crossed. Nobody notices until the architecture has eroded, because diffs show lines, not structure."**

- **Who:** teams of 3–50 engineers on JS/TS and/or Python codebases, especially mixed monorepos. Also
  individual maintainers of mid-size OSS projects who review outside contributions.
- **Frequency:** every PR, which means daily.
- **Today's options:**
  - dependency-cruiser for JS (requires writing rules in executable JS config) and import-linter for Python
    (requires writing contracts), each single-ecosystem;
  - Nx boundaries for Nx monorepos only;
  - CodeScene (commercial);
  - or nothing, which is the common case [Judgement].
- **Why an AI assistant does not replace it:** it needs the full graph at two commits, computed the same way
  every time. A reviewer bot that "reads the diff" sees changed lines, not the transitive structure, and its
  verdict is not reproducible.
- **Why it is demonstrable in a minute:** one PR comment such as "This PR adds `api → db` (bypasses
  `services/`), creates the cycle `auth ↔ users`, and touches `utils/date.ts`, which 140 modules depend on",
  with file:line links.

The full direction comparison, including alternatives, is in [06-product-direction.md](06-product-direction.md).

## 5. Who it is **not** for (explicit non-goals)

- People who want prose explanations of a repo: DeepWiki and Code Wiki serve them.
- People who want an MCP code graph for their agent as the main product: a saturated category (03 §7). Code
  Compass may expose MCP as a secondary interface over the same index.
- Security scanning (SAST): Semgrep, CodeQL, Sonar.
- **Configuration, environment variables, secrets and infrastructure mapping.** These are covered by a
  separate product in the same portfolio, so Code Compass stays out of that area entirely.

## 6. Evidence still missing (to collect before heavy investment)

- [ ] Demand evidence E1–E3 ([18 §4](18-success-criteria.md)): how often reviewers raise structure by hand,
      whether teams later undo what `diff` would flag, and how big the mixed JS/TS + Python segment is.
- [ ] A dry run of `diff` output on 20 real merged PRs from 5 OSS repos, hand-rated "useful / noise / wrong"
      (validation plan in [10-killer-feature.md](10-killer-feature.md)).
- [ ] Check whether code-review-graph or dependency-cruiser ship a zero-config, cross-language structural
      diff during the build window (competitive risk, 17).
