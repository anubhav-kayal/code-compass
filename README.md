# Code Compass

**Code Compass shows how a pull request changes your codebase's structure:** the new dependencies, import
cycles and layer crossings it introduces, and which modules and tests sit downstream. It runs locally and
in CI, sends no code anywhere, and uses no AI in the analysis: every finding comes with the file and line
of the import that caused it.

> **Status: pre-alpha.** The engine and the `diff` and `check` commands work for JavaScript and
> TypeScript. Nothing is published to npm yet, so run it from a clone (below). Next: engine hardening,
> the GitHub Action, a VS Code extension, then Python. The plan and the measurements behind it are in
> [`docs/planning/`](docs/planning/00-index.md).

## What it does

```console
$ code-compass diff --base 7f0137d^ --head 7f0137d
Code Compass  7f0137d^ (merge-base 13c8da5) → 7f0137d (7f0137d)

⚠ Layering reversal  source/errors → source/utils
  source/utils already depends on source/errors (8 edges), so the folders now form a cycle
  source/errors/ForceRetryError.ts:2 → source/utils/is.ts
  import {isError} from '../utils/is.js';

1 new dependency · 0 removed
30 likely affected tests (--format json lists them)
214 resolved · 0 unresolved · 90 files · 183 ms
```

That is the real output for [ky `7f0137d`](https://github.com/sindresorhus/ky/commit/7f0137d). Day to day you run
`code-compass diff` with no arguments: your working tree against the default branch.

- **`code-compass diff`** compares the merge-base of `--base` (default: the default branch) with `--head`
  (default: your working tree, uncommitted changes included). It reports:
  - **layering reversals**: a new dependency between two folders where the reverse already existed;
  - **new import cycles**, labelled new or as growing an existing cycle cluster;
  - new dependencies between areas, removed dependencies and new external packages;
  - new edges into widely imported modules;
  - likely affected tests (within two imports of a changed file) and new unresolved imports.
- **`code-compass check`** reports import cycle clusters, unresolved imports and parse errors in one snapshot.
- **`--format terminal|json|md`**: JSON is a versioned contract (`schemaVersion: 1`). Markdown is written for
  pull request comments, and inside GitHub Actions it links every finding to the line that caused it.
- **`--fail-on`** turns findings into exit code 1, for example `--fail-on reversal,new-cycle`.
  - Exit code 2 means a usage or git problem, such as an unknown ref or a shallow clone.
  - Exit code 3 means a bug in Code Compass.

Named imports from barrel files (`index.ts` re-exports) are traced to the module that declares them. That
way a change to one file does not look like a change to everything the barrel re-exports. tsconfig `paths`
(per file, nested configs included), npm, yarn and pnpm workspaces, NodeNext `.js` specifiers, `require`
and dynamic `import()` with a literal are all resolved. Nothing resolves into `node_modules`.

## Accuracy

The engine's module edges are checked against the TypeScript compiler (`ts.resolveModuleName`) on pinned
open-source repositories, with `npm run accuracy`:

| Repository | Files | Edges | Precision | Recall | Graph build |
|---|---|---|---|---|---|
| ky | 99 | 185 | 1.000 | 1.000 | 49 ms |
| express | 142 | 154 | 1.000 | 1.000 | 62 ms |
| nest | 2,389 | 6,866 | 1.000 | 1.000 | 338 ms |

These repositories are small to medium and conventional. Accuracy on monorepos with unusual build setups
is not measured yet.

## Try it

Requires Node.js 22 or later and git.

```sh
git clone https://github.com/anubhav-kayal/code-compass && cd code-compass
npm install && npm run build
cd /path/to/your/repo
node /path/to/code-compass/packages/cli/dist/bin.js diff --base main
```

## Develop

```sh
npm test               # unit and integration tests (Vitest)
npm run build          # TypeScript project build
npm run accuracy       # clones pinned fixtures into .fixtures/ and measures accuracy
```

## The previous version

Code Compass started as a "chat with your repository" web app (Express, React, MongoDB, Neo4j, an LLM).
An audit found that its parser recovered almost none of the real module structure, so it was retired.
It is preserved, unmaintained, at the git tag [`v0-rag`](../../tree/v0-rag). The reasons are in
[`docs/planning/01-current-state-audit.md`](docs/planning/01-current-state-audit.md).

## Licence

[MIT](LICENSE)
