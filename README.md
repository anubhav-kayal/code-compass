# Code Compass

**Code Compass shows how a pull request changes your codebase's structure:** the new dependencies, import
cycles and layer crossings it introduces, and which modules and tests sit downstream. It runs locally and
in CI, sends no code anywhere, and uses no AI in the analysis: every finding comes with the file and line
of the import that caused it.

> **Status: pre-alpha, under construction.** Nothing is published to npm yet. JavaScript and TypeScript
> come first; Python is next. The plan, the measurements behind it and the roadmap are in
> [`docs/planning/`](docs/planning/00-index.md).

## What it will do

```console
$ code-compass diff
source/errors now depends on source/utils, which already depends on it.

Needs a decision
  ⇄ source/errors → source/utils   layering reversal
    source/errors/ForceRetryError.ts:2  import {isError} from '../utils/is.js'
    8 existing imports go the other way.

Likely affected tests (within 2 imports): 30
```

- `code-compass diff`: compare the merge-base with your branch and report layering reversals, new import
  cycles, new dependencies between areas, new external packages and unresolved imports.
- `code-compass check`: analyse the current tree; list import cycles and unresolved imports; act as a CI gate.
- Output as terminal text, JSON (a versioned contract) or Markdown for pull request comments.

## Develop

Requires Node.js 22 or later and git.

```sh
npm install
npm test
```

## The previous version

Code Compass started as a "chat with your repository" web app (Express, React, MongoDB, Neo4j, an LLM).
An audit found that its parser recovered almost none of the real module structure, so it was retired.
It is preserved, unmaintained, at the git tag [`v0-rag`](../../tree/v0-rag). The reasons are in
[`docs/planning/01-current-state-audit.md`](docs/planning/01-current-state-audit.md).

## Licence

[MIT](LICENSE)
