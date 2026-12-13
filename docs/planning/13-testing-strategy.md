# 13 — Testing Strategy

> Code Compass sells correctness, so the test suite **is** the product's evidence. Today there are zero
> tests (01 §1). The harness in `evidence/scripts/` is the seed of the accuracy suite below.

## 1. Test layers

```mermaid
flowchart TB
  U["Unit<br/>extractors, resolvers, analyses<br/>(ms, hundreds)"] --> S["Synthetic edge-case repos<br/>one behaviour per mini-repo<br/>(seconds, ~150 cases)"]
  S --> G["Golden snapshots<br/>JSON + markdown + terminal output<br/>on pinned real repos"]
  G --> A["Accuracy harness<br/>vs compiler / reference ground truth<br/>(minutes, release gate)"]
  A --> E["End-to-end<br/>CLI binary, Action in a sandbox repo,<br/>viewer via Playwright"]
  E --> P["Performance + fuzz<br/>bench suite (11), adversarial inputs"]
```

| Layer | Runs | Gate |
|---|---|---|
| Unit + synthetic | Every PR, three OSes | Must pass |
| Golden snapshots | Every PR | Must pass. Updating snapshots requires a reviewed diff |
| Accuracy harness (small and medium fixtures) | Every PR | No regression beyond 0.2 percentage points; absolute thresholds from 08 §8 |
| Accuracy harness (large fixtures) | Nightly | Alerts |
| E2E (CLI, Action, viewer) | Every PR (CLI); nightly (Action sandbox) | Must pass |
| Performance | Every PR (small/medium), weekly (large) | Over 15% regression fails (11 §5) |

## 2. Synthetic edge-case suite

Each case is a tiny repo under `fixtures/synthetic/<lang>/<case>/` with an `expected.json` of edges,
written by hand. Cases come from the defects measured in 01 and from the competitors' issue trackers
(03 §2).

| Area | JS/TS cases | Python cases |
|---|---|---|
| Syntax | multi-line imports · `import type` / `export type` · `import X, {y}` · `import * as` · side-effect imports · `export * from` · `export {a as b} from` · dynamic `import()` literal/template · `require` / `require.resolve` · JSX/TSX · decorators · `import x = require()` | `from a import (b,\n c)` · relative levels 1–3 · `import a.b.c as d` · imports inside functions · `TYPE_CHECKING` · `try/except ImportError` · `importlib.import_module` · `__import__` · docstrings containing "import" or "class" (a false positive today, 01 §4.2) · `# noqa` comments |
| Resolution | NodeNext `.js` → `.ts` · `.mjs/.cjs/.mts/.cts` · tsconfig `paths` + `baseUrl` · `extends` chains · project `references` · npm/pnpm/yarn workspaces · `package.json` `exports`/`imports` (`#internal`) · `index` resolution · `.d.ts` siblings · case sensitivity · symlinked packages | src layout · flat layout · multiple roots · namespace packages (PEP 420) · `__init__` re-export vs submodule ambiguity · `conftest.py` · same module name in two roots → `ambiguous` · `__main__.py` |
| Barrels | named re-export chain (depth 3) · `export *` collision · circular barrels · namespace import of a barrel · re-export of default | `__init__` re-exports · `__all__` |
| Graph | 2-cycle · long cycle · cycle through type-only edges (excluded from runtime cycles) · self-import · cycle extension vs new cycle (10 §8) | Same |
| Diff | added/removed edge · file rename (`git mv`) with no structural change → quiet · move a file across folders → area edges change · new external package · unresolved introduced · rule file changed in the PR (base rules apply) | Same |
| Robustness | empty file (crashed v0: 01 I-3) · BOM · CRLF · 5 MB minified file (skipped) · binary with `.js` extension · `._*` AppleDouble · invalid syntax (parse-error finding, run continues) · non-UTF-8 · symlink loop · symlink outside the repo (not followed) | Same, plus Python 2 syntax (parse-error) |

## 3. Ground truth and accuracy metrics

| Language | Ground truth | Notes |
|---|---|---|
| JS/TS | TypeScript compiler API: `ts.preProcessFile` / AST plus `ts.resolveModuleName` with the repo's tsconfig | Implemented in `scripts/accuracy.ts`. The shipped engine matches it 1.000/1.000 on ky, express and nest |
| JS/TS runtime (added 2026-12-13) | A runtime resolution oracle for JS fixtures, beside the TypeScript one | The TypeScript resolver shares two blind spots with the engine: it prefers `foo.d.ts` over `foo.js`, and it is case-insensitive on macOS. Disagreements between the two oracles are triaged by hand (CC-113) |
| Python | `ast` plus an independent resolver (`evidence/scripts/truth_python.py`). **Cross-checked** against a mature graph builder (candidate: grimp, the engine behind import-linter: **[Hypothesis]** that it fits as an oracle; verify licence and behaviour in Phase 1) | Two oracles; disagreements are triaged by hand into the synthetic suite |
| Go (v2) | `go list -json -deps` | Exact |
| Precise symbols (later) | SCIP indexers (scip-typescript, scip-python) on fixtures that build | Only for `inferred` symbol-edge precision |

**Metrics per fixture**, reported as a table in CI and in the README:
- internal module edge **precision and recall**, overall and by edge kind (static, type, dynamic,
  re-export, require);
- barrel attribution accuracy (synthetic);
- unresolved rate, excluding computed specifiers;
- for `diff`: **finding precision** on labelled PR ranges (§4) and quiet rate;
- for "likely affected tests": recall against tests that actually failed in CI (10 §9 V3).

**Fixture corpus** (pinned SHAs, cloned on demand into a cache, never vendored):

| Fixture | Why |
|---|---|
| ky | ESM/NodeNext `.js` specifiers (0% recall in v0) |
| express | CommonJS |
| nest | TS monorepo, workspaces, barrels, 20 cycle clusters |
| A Vite + React app with `@/` aliases | tsconfig `paths` |
| A pnpm workspace monorepo | Workspaces and `exports` |
| A Next.js app | App router, aliases, server/client split |
| A CommonJS library with sibling `.d.ts` files | Runtime file vs declaration file (CC-106) |
| flask | Python src layout (crashed v0) |
| A Django project | Apps, relative imports, settings modules |
| A FastAPI app | Routers, `Depends` |
| A mixed JS + Python repo | The headline use case |
| VS Code (nightly only) | Scale |

## 4. Labelled diff findings

`fixtures/prs/<repo>.json` lists 20 merged PR ranges per repo, each with hand labels for the findings
expected ("reversal: source/errors → source/utils") and for findings that must **not** appear. Two
raters label them, and disagreements are discussed and recorded. This set measures:
- **precision of findings:** whether each reported finding is real and is the right category;
- **quiet rate:** the share of PRs without structural change that produce no comment.

Seed it from the spike (`evidence/raw/spike-diff.jsonl`, 121 commits). ky `7f0137d` is the first positive
label.

## 5. Property and differential tests

| Property | How |
|---|---|
| Determinism | Run twice and compare byte-identical JSON. Shuffle file order and get identical output |
| Cache transparency | Output with `--no-cache` equals output with a warm cache |
| Diff symmetry | `diff A..B` added edges = `diff B..A` removed edges |
| Rename invariance | `git mv` without content change gives no structural findings, only path-renamed edges |
| Parser differential | oxc vs the TS compiler on random files from fixtures; any disagreement becomes a synthetic case |
| Fuzzing | `fast-check` generated import statements; long-line adversarial inputs (seeded from `evidence/scripts/redos-check.ts`) |

## 6. Interface tests

- **CLI:** `execa` the built binary on synthetic repos, asserting exit codes, stdout/stderr separation,
  `NO_COLOR`, and Windows paths.
- **Markdown/comment:** golden snapshots, plus a length check: the comment stays under GitHub's 65,536-char
  limit, truncating with a link to the report.
- **Action:**
  - a sandbox repository with scripted PRs (clean, reversal, new cycle, fork PR) runs nightly;
  - the comment upsert is idempotent across re-runs;
  - `act` is used for local smoke tests only.
- **Viewer and HTML report** (19):
  - Playwright flows: open the map, expand a folder, open the diff, keyboard-only navigation;
  - `@axe-core/playwright` with zero serious violations;
  - visual snapshots per theme;
  - the report opens offline (no network requests).
- **Language server and VS Code extension** (CC-121, CC-122):
  - protocol tests for the server without VS Code (diagnostics, custom requests, incremental updates);
  - a property test: random edits applied incrementally give the same graph as a cold rebuild;
  - `@vscode/test-cli` integration tests on a fixture repo on Linux, macOS and Windows;
  - a smoke test of each platform VSIX before publishing.
- **MCP:** a contract test that lists tools, calls each one, checks the read-only behaviour and the
  repo-root jail.

## 7. Security tests (05 §3 target threat model)

- Config cannot execute code: a malicious `compass.json` with a `__proto__` payload, huge numbers or deep
  nesting is rejected.
- Path traversal: an import `../../../../etc/passwd` never reads outside the repo root. Symlinks pointing
  outside are not followed.
- Resource bounds: 100k-file synthetic repo, a 50 MB file and a 10k-deep re-export chain all finish within
  limits.
- The viewer binds to `127.0.0.1` only, and requests without the session token are rejected.
- The Action never checks out or executes PR code with a write token (workflow lint in CI).

## 8. Minimal tests for v0 (only if v0 is patched before the freeze)

Four regression tests that guard the safety patch (05 §5) and nothing more:
1. Reindex does not duplicate chunks.
2. Deleting a repo removes its chunks and graph.
3. An empty file does not fail indexing.
4. The server binds to localhost.
