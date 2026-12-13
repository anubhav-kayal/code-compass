"""Ground-truth extractor for Python files (run with `python3 -I`).

Usage: python3 -I truth_python.py <repo_root> <file1> <file2> ...
Prints JSON: {file: {"symbols": [...], "imports": [...], "internal": [...]}}

- symbols: every def / async def / class, with kind and 1-based line of the
  `def`/`class` keyword (decorators excluded), and whether it is nested in a class.
- imports: module-level edge sources in the same textual form Code Compass
  stores ("." * level + module), plus imported names.
- internal: repo files each import resolves to (relative imports resolved
  against the package directory; absolute imports resolved against the repo
  root and a `src/` root if present; `from pkg import sub` also tries
  pkg/sub.py). This is a best-effort resolver, documented as such.
"""
import ast
import json
import os
import sys

root = os.path.abspath(sys.argv[1])
files = sys.argv[2:]
roots = [root] + [os.path.join(root, d) for d in ("src", "lib") if os.path.isdir(os.path.join(root, d))]


def candidates(base_dir, dotted):
    parts = [p for p in dotted.split(".") if p]
    path = os.path.join(base_dir, *parts) if parts else base_dir
    return [path + ".py", os.path.join(path, "__init__.py")]


def resolve(base_dirs, dotted, names):
    found = []
    for b in base_dirs:
        for c in candidates(b, dotted):
            if os.path.isfile(c):
                found.append(c)
                break
        for n in names:
            for c in candidates(b, (dotted + "." + n) if dotted else n):
                if os.path.isfile(c):
                    found.append(c)
                    break
        if found:
            break
    return sorted({os.path.relpath(f, root).replace(os.sep, "/") for f in found})


out = {}
for rel in files:
    p = os.path.join(root, rel)
    try:
        src = open(p, encoding="utf-8").read()
        tree = ast.parse(src)
    except Exception as e:  # syntax errors, py2 files, encodings
        out[rel] = {"error": str(e)}
        continue

    symbols = []

    def visit(node, in_class, depth):
        for child in ast.iter_child_nodes(node):
            if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                symbols.append({"name": child.name, "kind": "method" if in_class else ("function" if depth == 0 else "nested"), "line": child.lineno})
                visit(child, False, depth + 1)
            elif isinstance(child, ast.ClassDef):
                symbols.append({"name": child.name, "kind": "class", "line": child.lineno})
                visit(child, True, depth + 1)
            else:
                visit(child, in_class, depth)

    visit(tree, False, 0)

    imports, internal = [], set()
    pkg_dir = os.path.dirname(p)
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for a in node.names:
                imports.append({"source": a.name, "names": [a.name], "line": node.lineno})
                internal.update(resolve(roots, a.name, []))
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            source = "." * node.level + mod
            names = [a.name for a in node.names]
            imports.append({"source": source, "names": names, "line": node.lineno})
            if node.level:
                base = pkg_dir
                for _ in range(node.level - 1):
                    base = os.path.dirname(base)
                internal.update(resolve([base], mod, names))
            else:
                internal.update(resolve(roots, mod, names))
    internal.discard(rel)
    out[rel] = {"symbols": symbols, "imports": imports, "internal": sorted(internal)}

print(json.dumps(out))
