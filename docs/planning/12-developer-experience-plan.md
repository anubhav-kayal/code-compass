# 12 — Developer Experience Plan

> DX here has two audiences: **users** (install, first run, CI) and **contributors** (clone, build, test,
> add a language). The current state is in 01 §1. It fails at the first step: `npm install` breaks on
> Node 26, and the stack needs five processes and Docker.

## 1. First-run experience (the 60-second rule)

```console
$ npx code-compass check
✔ 2,389 files · 6,866 import edges (6,866 resolved · 0 ambiguous · 0 unresolved) · 1.4 s
  Structure: 14 top-level areas · 20 cycle clusters (largest: 55 modules in packages/core)
  Inferred layers (from folder graph):  common → core → {platform-*, microservices, websockets} → testing
  No rules configured. Run `code-compass init` to save these layers as rules.

$ git switch my-feature && npx code-compass diff
✔ base: merge-base(origin/main) a1b2c3d · head: HEAD · 3 files changed · 0.9 s (warm)
⚠ 1 layering reversal
  source/errors → source/utils   (source/utils → source/errors exists: 5 edges)
    source/errors/ForceRetryError.ts:2   import {isError} from '../utils/is.js'
ℹ 1 new dependency · 30 likely affected tests (--tests to list)
exit 1  (fail-on: reversal)
```

The first screen is illustrative, assembled from measured nest numbers. The second uses the real ky
`7f0137d` result from 10 §5.

**Principles:**
- **No config, no account, no network, no Docker.** Node ≥ 22 is the only prerequisite. A standalone
  binary removes even that later (§5).
- **One line of summary first.** Details are indented and every line can be copied (`path:line`).
- **Plain-language hints** on every warning and error. Each error has a stable code (`CC1001`) linking to
  docs.
- **`NO_COLOR`, `--quiet`, `--json` everywhere.** Machine output goes to stdout only; logs go to stderr.

## 2. CLI specification (v0.1 → v0.3)

| Command | Purpose | Key flags | Ships |
|---|---|---|---|
| `check` | Analyse the current tree; report rule violations and cycles; CI gate | `--rules`, `--baseline`, `--fail-on <kinds>`, `--format` | v0.1 |
| `diff` | Structural diff, merge-base → head (10) | `--base <ref>` (default: upstream/default branch), `--head <ref|WORKTREE>`, `--depth <n>`, `--tests`, `--fail-on`, `--format` | v0.1 |
| `init` | Write `compass.json` with inferred layers, plus a baseline of current violations | `--depth`, `--force` | v0.1 |
| `explain <path>` | Why is this edge or module here? Shows resolution steps (tsconfig path used, barrel chain) | — | v0.1 (debuggability is part of accuracy) |
| `doctor` | Environment checks: git version, shallow clone, cache health, node version, unresolved hot spots | — | v0.1 |
| `impact <path>` | Dependents/dependencies of a module, hop-limited | `--hops`, `--reverse`, `--format` | v0.2 |
| `report` | Single-file HTML report (19) | `--diff <base>..<head>`, `--out` | v0.2 |
| `serve` | Local viewer on `127.0.0.1` | `--port`, `--open` | v0.3 |
| `hotspots` | Churn × fan-in × size table | `--since 6.months` | v0.3 |
| `mcp` | Read-only MCP server over stdio | — | v0.3 |

**Global flags:** `--cwd`, `--include/--exclude <glob>`, `--timings`, `--verbose`, `--no-cache`,
`--format terminal|json|md|sarif|html`.

**Exit codes:** `0` = OK · `1` = findings matched `--fail-on` · `2` = usage/config error · `3` = internal
error (with an issue template link).

**Output contract:** `--format json` has `schemaVersion`, and its JSON Schema is published. Breaking
changes need a major version. Snapshot tests guard it (13).

## 3. Configuration (`compass.json`): data only

```jsonc
{
  "$schema": "https://code-compass.dev/schema/v1.json",
  "include": ["src/**", "app/**"],
  "exclude": ["**/__generated__/**"],
  "generated": ["src/gql/**"],              // imports into these are expected even if the files are not in git
  "layers": [                                // top may import lower; lower may not import higher
    ["app/api", "web/pages"],
    ["app/services"],
    ["app/db", "app/models"]
  ],
  "rules": [
    { "name": "no-ui-in-core", "severity": "error",
      "from": "packages/core/**", "to": "packages/ui/**", "allow": false },
    { "name": "tests-only-via-public-api", "severity": "warn",
      "from": "**/*.test.ts", "to": "src/**/internal/**", "allow": false }
  ],
  "failOn": ["rule:error", "reversal", "cycle:new"],
  "baseline": ".code-compass/baseline.json"
}
```

- **No executable config,** because the Action runs on untrusted PR heads. Rules are read from the **base**
  ref in CI, so a PR cannot loosen its own rules (05 §3).
- `compass.json` can also live under `[tool.code-compass]` in `pyproject.toml` or `"codeCompass"` in
  `package.json`.
- Unknown keys are an error with a "did you mean" hint, not silently ignored.

## 4. GitHub Action

```yaml
# .github/workflows/structure.yml
name: structure
on: pull_request
permissions: { contents: read, pull-requests: write, checks: write }
jobs:
  compass:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }        # merge-base needs history
      - uses: code-compass/action@v0
        with:
          fail-on: reversal,cycle:new,rule:error
          comment: auto                  # only when there are structural changes; collapses when resolved
```

- **One comment per PR,** upserted through a hidden marker and never duplicated. It is edited to "✓
  resolved" when a later push removes the findings.
- **Check run** with annotations on the importing line. SARIF upload is optional.
- **Fork PRs:** the token is read-only, so findings go to the job summary only. Documented, with no
  `pull_request_target` workaround.
- **Cache:** `actions/cache` for `.code-compass/cache.sqlite`.
- **Version pinning:** `@v0` moves; immutable tags plus a SHA pin are recommended in the docs.

## 5. Distribution

| Channel | When | Notes |
|---|---|---|
| VS Code extension (Marketplace and Open VSX) | v0.1 | Platform-specific VSIX packages (`vsce package --target`) because oxc ships native N-API binaries; Open VSX covers Cursor, VSCodium and Windsurf (§9) |
| npm (`code-compass`, `npx`) | v0.1 | oxc and tree-sitter ship prebuilt or WASM, so **no node-gyp**. Check the name is available before launch (17) |
| GitHub Action (`code-compass/action`) | v0.1 | Node 20/22 action runtime, bundled with `ncc`/`esbuild` |
| `pipx` / `uvx` shim (`code-compass` on PyPI) | v0.2 | For Python-only teams. A thin wrapper that runs the bundled Node binary, or tells the user to install Node |
| Standalone binaries (Node SEA or Bun compile) | v0.3 | macOS/Linux/Windows; Homebrew tap |
| pre-commit hook (`.pre-commit-hooks.yaml`) | v0.2 | `code-compass check --staged` |
| Docker image | Only on request | Not needed for local-first use |

## 6. Documentation set

1. **README** (14 §2): what it is, a 20-second GIF, install, the accuracy table, and comparisons.
2. **Getting started:** `check` → `init` → Action, in 5 minutes.
3. **Concepts:** edges, confidence, barrels, inferred layers, baselines.
4. **Configuration reference**, generated from the JSON Schema.
5. **CI recipes:** GitHub, GitLab, pre-commit.
6. **Accuracy:** method, fixtures, latest numbers, and known blind spots (08 §2).
7. **Troubleshooting:** error codes; `explain`; `doctor`.
8. **Contributing:** architecture, adding a language or framework detector (08 §7), and fixtures.

## 7. Contributor experience

| Aspect | Target |
|---|---|
| Setup | `git clone && npm ci && npm test` in under 2 minutes; no Docker or services |
| Repo layout | 07 §4; one package per concern |
| Tests | `npm test` (unit + fixture snapshots, under 60 s); `npm run accuracy` (ground-truth harness, minutes); `npm run bench` |
| Tooling | TypeScript strict, ESLint flat config, Prettier, Vitest, Changesets for releases, Renovate |
| CI | Lint, typecheck, unit, accuracy gate, bench smoke, on Linux/macOS/Windows × Node 22/24 |
| First issues | Framework entry detectors, fixtures, error-message improvements, output formats; labelled `good first issue` with pointers |
| Debugging | `--timings`, `--verbose`, `explain`, and the `CC_DEBUG=resolver` env var to trace resolution |
| Repo hygiene | `.gitignore` includes `._*`, `.DS_Store` and `.code-compass/`; `.gitattributes` for line endings |

## 8. Fixes to today's DX blockers (if any v0 code survives)

| Blocker (01) | Fix |
|---|---|
| `npm install` fails on Node 26 (`tree-sitter@0.21` native build) | Remove the unused dependency |
| `npm run lint` fails (no config) | Add a flat config, or remove the script |
| No lockfile committed | Commit `package-lock.json` |
| Five services needed | Superseded by the local CLI |

## 9. Editor experience: VS Code (added 2026-12-13)

**Goal:** the same findings as the PR comment, but while the change is being written, before review.
Built right after the GitHub Action (15, CC-120…CC-128).

**Install to first value:** install the extension → open a trusted git repository → within one cold
`check` time the status bar shows the summary against the merge-base with the default branch. No
configuration, no account, no network.

| Surface | Behaviour |
|---|---|
| Status bar | "Compass: 1 reversal · 2 new packages", or "No structural changes". Click opens the tree |
| Problems panel | A diagnostic on the import line: reversals and new cycles as warnings, unresolved imports as info. Related information points at the base evidence (the reverse edges). Quick fixes: *Show why*, *Add to baseline* |
| "Structural changes" tree | The sections and order of the PR comment; each entry opens its `file:line` |
| Hover on an import | Resolved target, the barrel chain (`via`), the target's fan-in |
| Commands | *Compare with ref…*, *Check cycles*, *Show importers of this file*, *Copy PR comment* |
| Settings | `codeCompass.baseRef`, `codeCompass.depth`, `codeCompass.severity.*`; `compass.json` wins when present |
| Later (Phase 4) | A webview with the shared viewer (Map, Diff, Impact, Matrix), themed by `--vscode-*` variables |

**Rules for the extension:**
- Native UI first (Problems, tree views, hovers, status bar); a webview only where a picture is needed.
- Runs only in trusted workspaces (it runs git and reads repository config); no virtual workspaces.
- All analysis runs in the language server process; the extension host never parses.
- Updates on save (debounced), not on every keystroke; unsaved buffers are a later option.
- Budgets on nest: warm update after a save ≤ 300 ms; server memory ≤ 300 MB.

