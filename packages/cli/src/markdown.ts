import path from "node:path";
import type { DiffReport, ModuleEdge, Span } from "@code-compass/core";

export interface MarkdownOptions {
  /** e.g. https://github.com/owner/repo/blob: evidence then links to the head commit. */
  blobUrl?: string;
  /** Longest list shown before "…and N more". */
  limit?: number;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Inline code that survives backticks in the content. */
const code = (s: string) => (s.includes("`") ? `\`\` ${s} \`\`` : `\`${s}\``);

/** Table cells cannot contain raw pipes or newlines. */
const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

const capped = <T>(items: T[], limit: number, line: (item: T) => string) => [
  ...items.slice(0, limit).map(line),
  ...(items.length > limit ? [`- …and ${items.length - limit} more`] : []),
];

const details = (summary: string, body: string[]) => ["", `<details><summary>${summary}</summary>`, "", ...body, "", "</details>"];

export function renderDiffMarkdown(r: DiffReport, opts: MarkdownOptions = {}): string {
  const limit = opts.limit ?? 50;
  const where = (file: string, span: Span, commit = r.head.commit) => {
    const label = code(`${path.posix.basename(file)}:${span.line}`);
    return opts.blobUrl && commit ? `[${label}](${opts.blobUrl}/${commit}/${file}#L${span.line})` : label;
  };
  const evidence = (e: ModuleEdge) => `${where(e.from, e.span)} ${code(e.span.text)}`;
  const arrow = (e: { from: string; to: string }) => `${code(e.from)} → ${code(e.to)}`;

  const newCycles = r.cycles.filter((c) => c.kind === "new");
  const grown = r.cycles.filter((c) => c.kind === "extends-existing");
  const summary = [
    r.reversals.length && plural(r.reversals.length, "layering reversal"),
    newCycles.length && plural(newCycles.length, "new cycle"),
    grown.length && `${plural(grown.length, "cycle")} inside existing clusters`,
    r.moved.length && plural(r.moved.length, "moved file"),
    r.added.length && plural(r.added.length, "new dependency", "new dependencies"),
    r.externals.added.length && plural(r.externals.added.length, "new package"),
    r.unresolved.length && plural(r.unresolved.length, "unresolved import"),
  ].filter(Boolean);
  const out = [`### 🧭 Code Compass: ${r.structural && summary.length ? summary.join(" · ") : "no structural changes"}`];

  if (r.reversals.length) {
    const pairs = new Map(r.reversals.map((x) => [`${x.fromFolder}\0${x.toFolder}`, x]));
    for (const x of pairs.values())
      out.push(`**${code(x.fromFolder)} now depends on ${code(x.toFolder)}, but ${code(x.toFolder)} already depends on ${code(x.fromFolder)}** (folder cycle)`);
    out.push("", "| | Edge | Evidence |", "|---|---|---|");
    for (const x of r.reversals) out.push(`| ⚠️ reversal | ${cell(arrow(x.edge))} | ${cell(evidence(x.edge))} |`);
    const reverse = [...new Map(r.reversals.flatMap((x) => x.reverseEdges).map((e) => [`${e.from}\0${e.to}`, e])).values()];
    out.push(...details(`Existing reverse edges (${reverse.length})`, capped(reverse, limit, (e) => `- ${where(e.from, e.span, r.base.commit)} ${code(e.from)} → ${code(e.to)}`)));
  }

  if (r.moved.length) {
    const shown = r.moved.slice(0, 3).map((m) => `${code(m.from)} → ${code(m.to)}`).join(", ");
    out.push("", `${plural(r.moved.length, "file")} moved (edges compared after the move): ${shown}${r.moved.length > 3 ? ", …" : ""}`);
  }

  if (r.cycles.length) {
    out.push("");
    for (const c of r.cycles) {
      const p = c.path.map(code).join(" → ");
      out.push(c.kind === "new" ? `**New cycle:** ${p}` : `Extends an existing cycle cluster of ${c.clusterSize} modules: ${p}`, `  closed by ${evidence(c.edge)}`, "");
    }
  }

  if (r.externals.added.length || r.externals.removed.length) {
    out.push("");
    if (r.externals.added.length)
      out.push(`**New packages:** ${r.externals.added.map((x) => `${code(x.name)} (${plural(x.uses, "import")}, first in ${where(x.first.from, x.first.span)})${x.testOnly ? " (tests/stories only)" : ""}`).join(", ")}`);
    if (r.externals.removed.length) out.push(`No longer imported: ${r.externals.removed.map(code).join(", ")}`);
  }

  if (r.hubEdges.length)
    out.push("", "**Edges into widely used modules:**", ...capped(r.hubEdges, limit, (h) => `- ${arrow(h.edge)} (${h.fanIn} importers)`));

  if (r.unresolved.length)
    out.push("", `**Unresolved imports (${r.unresolved.length}):**`, ...capped(r.unresolved, limit, (u) => `- ${code(u.specifier)} in ${where(u.from, u.span)}: ${u.reason}`));

  if (r.areaEdges.length) {
    const rows = capped(r.areaEdges, limit, (a) => `| ${code(`${a.fromFolder} → ${a.toFolder}`)} | ${cell(arrow(a.edge))} | ${cell(evidence(a.edge))} |`);
    out.push(...details(`New dependencies between areas (${r.areaEdges.length})`, ["| Areas | Edge | Evidence |", "|---|---|---|", ...rows]));
  }
  if (r.removed.length || r.removedAreas.length) {
    const areas = r.removedAreas.map((a) => `- area ${code(`${a.fromFolder} → ${a.toFolder}`)} no longer exists`);
    out.push(...details(`Removed dependencies (${r.removed.length})`, [...areas, ...capped(r.removed, limit, (e) => `- ${arrow(e)}`)]));
  }
  if (r.affectedTests.length) out.push(...details(`Likely affected tests (${r.affectedTests.length})`, capped(r.affectedTests, limit, (t) => `- ${code(t)}`)));

  const s = r.stats.head;
  const short = (sha: string | null) => (sha ? sha.slice(0, 7) : "working tree");
  out.push(
    "",
    `Resolution: ${s.internal} resolved · ${s.unresolved} unresolved · ${s.modules} files · ${r.ms} ms`,
    `<sub>Base ${code(r.base.ref)} (merge-base ${short(r.base.commit)}) · head ${code(r.head.ref)} (${short(r.head.commit)}) · areas are folders at depth ${r.depth}</sub>`,
  );
  return out.join("\n") + "\n";
}
