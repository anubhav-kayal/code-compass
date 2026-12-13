import type { DiffReport, ModuleEdge } from "@code-compass/core";

export const edge = (from: string, to: string, line = 1, text = `import x from './${to}'`): ModuleEdge => ({
  from, to, kind: "static", specifier: to, typeOnly: false, span: { line, column: 1, text },
});

const stats = { modules: 99, imports: 318, internal: 254, external: 125, unresolved: 0, computed: 0, ms: 40 };

/** An empty diff report; pass the sections a test needs. */
export function report(parts: Partial<DiffReport> = {}): DiffReport {
  return {
    depth: 2, added: [], addedInTests: 0, removed: [], cycles: [], reversals: [], areaEdges: [], removedAreas: [],
    externals: { added: [], removed: [] }, hubEdges: [], affectedTests: [], unresolved: [], moved: [], structural: false,
    base: { ref: "main", commit: "1111111111111111111111111111111111111111" },
    head: { ref: "feature", commit: "7f0137d000000000000000000000000000000000" },
    changedFiles: [], stats: { base: stats, head: stats }, ms: 215,
    ...parts,
  };
}

/** The real ky 7f0137d result (docs/planning/10 §5). */
export const kyReversal = (() => {
  const added = edge("source/errors/ForceRetryError.ts", "source/utils/is.ts", 2, "import {isError} from '../utils/is.js';");
  return report({
    structural: true,
    added: [added],
    reversals: [{
      edge: added, fromFolder: "source/errors", toFolder: "source/utils",
      reverseEdges: [edge("source/utils/body.ts", "source/errors/ResponseSizeError.ts", 3), edge("source/utils/timeout.ts", "source/errors/TimeoutError.ts", 1)],
    }],
    affectedTests: Array.from({ length: 30 }, (_, i) => `test/t${String(i).padStart(2, "0")}.ts`),
  });
})();
