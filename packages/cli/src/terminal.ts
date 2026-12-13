import type { CheckReport, DiffReport, Span } from "@code-compass/core";

export interface TerminalOptions {
  color: boolean;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function palette(color: boolean) {
  const wrap = (open: number, close: number) => (s: string) => (color ? `\u001b[${open}m${s}\u001b[${close}m` : s);
  return { bold: wrap(1, 22), dim: wrap(2, 22), red: wrap(31, 39), yellow: wrap(33, 39), green: wrap(32, 39), cyan: wrap(36, 39) };
}

const at = (file: string, span: Span) => `${file}:${span.line}`;
const list = (items: string[], max = 3) => items.slice(0, max).join(", ") + (items.length > max ? `, … (${items.length - max} more)` : "");

export function renderDiffTerminal(r: DiffReport, opts: TerminalOptions): string {
  const c = palette(opts.color);
  const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "working tree");
  const out = [`${c.bold("Code Compass")}  ${r.base.ref} (merge-base ${short(r.base.commit)}) → ${r.head.ref === "WORKTREE" ? "working tree" : `${r.head.ref} (${short(r.head.commit)})`}`, ""];

  if (!r.structural) out.push(c.green("No structural changes."), "");

  if (r.moved.length) {
    const shown = r.moved.slice(0, 3).map((m) => `${m.from} → ${m.to}`).join(", ");
    out.push(`${plural(r.moved.length, "file")} moved (edges compared after the move): ${shown}${r.moved.length > 3 ? ", …" : ""}`, "");
  }

  for (const x of r.reversals) {
    out.push(
      `${c.red("⚠ Layering reversal")}  ${c.bold(`${x.fromFolder} → ${x.toFolder}`)}`,
      `  ${x.toFolder} already depends on ${x.fromFolder} (${plural(x.reverseEdges.length, "edge")}), so the folders now form a cycle`,
      `  ${at(x.edge.from, x.edge.span)} → ${x.edge.to}`,
      `  ${c.dim(x.edge.span.text)}`,
      "",
    );
  }

  for (const cy of r.cycles) {
    const label = cy.kind === "new" ? c.yellow("↻ New cycle") : c.dim(`↻ Cycle inside an existing cluster of ${cy.clusterSize} modules`);
    out.push(`${label}  ${cy.path.join(" → ")}`, `  closed at ${at(cy.edge.from, cy.edge.span)}`, "");
  }

  const lines: string[] = [];
  for (const x of r.externals.added) lines.push(`${c.cyan("+ New package")}  ${x.name} ${c.dim(`(${plural(x.uses, "import")}, first in ${at(x.first.from, x.first.span)})`)}${x.testOnly ? " (tests/stories only)" : ""}`);
  if (r.externals.removed.length) lines.push(`${c.dim("- No longer imported")}  ${r.externals.removed.join(", ")}`);
  for (const h of r.hubEdges) lines.push(`${c.cyan("◆ Into a widely used module")}  ${h.edge.from} → ${h.edge.to} ${c.dim(`(${h.fanIn} importers)`)}`);
  for (const u of r.unresolved) lines.push(`${c.yellow("? Unresolved")}  ${u.specifier} in ${at(u.from, u.span)} (${u.reason})`);
  if (lines.length) out.push(...lines, "");

  const counts = [
    plural(r.added.length, "new dependency", "new dependencies"),
    `${r.removed.length} removed`,
    r.areaEdges.length ? plural(r.areaEdges.length, "new edge between areas", "new edges between areas") : "",
    r.addedInTests ? `${r.addedInTests} in tests` : "",
  ].filter(Boolean);
  out.push(counts.join(" · "));
  if (r.affectedTests.length) out.push(`${plural(r.affectedTests.length, "likely affected test")} ${c.dim("(--format json lists them)")}`);
  const s = r.stats.head;
  out.push(c.dim(`${s.internal} resolved · ${s.unresolved} unresolved · ${s.modules} files · ${r.ms} ms`));
  return out.join("\n") + "\n";
}

export function renderCheckTerminal(r: CheckReport, opts: TerminalOptions): string {
  const c = palette(opts.color);
  const s = r.stats;
  const out = [
    `${c.bold("Code Compass check")}  ${r.snapshot.ref === "WORKTREE" ? "working tree" : `${r.snapshot.ref} (${r.snapshot.commit?.slice(0, 7)})`}`,
    c.dim(`${s.modules} modules · ${s.internal} resolved · ${s.unresolved} unresolved · ${s.external} external · ${s.ms} ms`),
    "",
  ];
  if (r.cycles.length) {
    out.push(c.yellow(`↻ ${plural(r.cycles.length, "cycle cluster")}`));
    for (const cl of r.cycles) out.push(`  ${cl.length} modules: ${list(cl)}`);
    out.push("");
  } else out.push(c.green("No import cycles."), "");
  for (const u of r.unresolved) out.push(`${c.yellow("? Unresolved")}  ${u.specifier} in ${at(u.from, u.span)} (${u.reason})`);
  for (const p of r.parseErrors) out.push(`${c.red("✗ Parse error")}  ${p.file}: ${p.messages[0]}`);
  return out.join("\n") + "\n";
}

export function renderCheckMarkdown(r: CheckReport): string {
  const parts = [
    r.cycles.length && plural(r.cycles.length, "cycle cluster"),
    r.unresolved.length && plural(r.unresolved.length, "unresolved import"),
    r.parseErrors.length && plural(r.parseErrors.length, "parse error"),
  ].filter(Boolean);
  const code = (s: string) => `\`${s}\``;
  const s = r.stats;
  return [
    `### 🧭 Code Compass check: ${parts.length ? parts.join(" · ") : "no cycles, everything resolved"}`,
    "",
    ...r.cycles.map((cl) => `- ${cl.length} modules: ${list(cl.map(code), 10)}`),
    ...r.unresolved.map((u) => `- unresolved ${code(u.specifier)} in ${code(at(u.from, u.span))}: ${u.reason}`),
    ...r.parseErrors.map((p) => `- parse error in ${code(p.file)}: ${p.messages[0]}`),
    "",
    `Resolution: ${s.internal} resolved · ${s.unresolved} unresolved · ${s.modules} files · ${s.ms} ms`,
  ].join("\n") + "\n";
}
