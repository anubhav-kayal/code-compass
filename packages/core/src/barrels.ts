import type { FileFacts } from "./ir.js";

/** Where an imported name is really declared, and the barrel modules passed through to get there. */
export interface Attribution {
  module: string;
  via: string[];
}

/** Barrel chains deeper than this are left on the barrel: real code never needs more. */
export const MAX_BARREL_DEPTH = 16;

/**
 * Trace a name imported from `module` through re-exports to the module that declares it (08 §4.3).
 * Returns null when the name cannot be traced (unresolved re-export, cycle, too deep, unknown name):
 * the caller then keeps the import on the barrel itself.
 */
export function createBarrelTracer(
  facts: ReadonlyMap<string, FileFacts>,
  resolveInternal: (fromFile: string, specifier: string) => string | null,
  maxDepth = MAX_BARREL_DEPTH,
): (module: string, name: string) => Attribution | null {
  const find = (m: string, name: string, via: string[], seen: Set<string>): Attribution | null => {
    if (via.length > maxDepth || seen.has(m)) return null;
    seen.add(m);
    const f = facts.get(m);
    if (!f) return null;
    if (f.exports.includes(name)) return { module: m, via };
    const next = [...via, m];

    for (const r of f.reexports) {
      if (r.names === "*") continue;
      const hit = r.names.find((n) => n.exported === name);
      if (!hit) continue;
      const target = resolveInternal(m, r.specifier);
      if (!target) return null;
      return hit.imported === "*" ? { module: target, via: next } : find(target, hit.imported, next, seen);
    }

    if (name === "default") return null; // `export *` never re-exports a default
    for (const r of f.reexports) {
      if (r.names !== "*") continue;
      const target = resolveInternal(m, r.specifier);
      const found = target ? find(target, name, next, seen) : null;
      if (found) return found;
    }
    return null;
  };

  return (module, name) => find(module, name, [], new Set());
}
