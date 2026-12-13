/**
 * Extracts the real data shown in docs/planning/ui/prototype.html: ky's file graph at 7f0137d, nest's
 * folder graph / DSM / cycle clusters / impact layers at 910b0c7, and the two diffs from spike-diff.jsonl.
 *
 *   OXC_DIR=<dir with oxc installed> npx tsx prototype-data.ts <ky-dir> <nest-dir> > ../../ui/prototype-data.json  (then wrapped as ui/prototype-data.js: window.CC_DATA = <json>)
 */
import fs from "fs";
import path from "path";
import { graph, snapshot, sccs, reverseReach } from "./spike-diff";

const TEST = /(\.(spec|test)\.[cm]?[jt]sx?$)|(^|\/)(__tests__|test|tests)\//;
const dir = (f: string, d: number) => f.split("/").slice(0, -1).slice(0, d).join("/") || ".";
const [kyDir, nestDir] = process.argv.slice(2);
const diffs = fs.readFileSync(path.join(__dirname, "../raw/spike-diff.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

function folderGraph(g: ReturnType<typeof graph>, depth: number, within?: string) {
  const files = [...g.files].filter((f) => !TEST.test(f) && (!within || f.startsWith(within + "/")));
  const fset = new Set(files);
  const nodes = new Map<string, number>();
  for (const f of files) nodes.set(dir(f, depth), (nodes.get(dir(f, depth)) ?? 0) + 1);
  const edges = new Map<string, number>();
  for (const e of g.edges) if (fset.has(e.from) && fset.has(e.to) && !e.typeOnly) {
    const a = dir(e.from, depth), b = dir(e.to, depth);
    if (a !== b) edges.set(`${a}>${b}`, (edges.get(`${a}>${b}`) ?? 0) + 1);
  }
  return { nodes: [...nodes].map(([id, files]) => ({ id, files })).sort((x, y) => y.files - x.files),
    edges: [...edges].map(([k, n]) => { const [from, to] = k.split(">"); return { from, to, n }; }) };
}

// ky at the reversal commit: whole production file graph (small enough to draw file by file).
const ky = graph(snapshot(kyDir, "7f0137d", "head"));
const kyProd = [...ky.files].filter((f) => !TEST.test(f));
const kyOut = {
  ref: "7f0137d", files: kyProd.map((f) => ({ id: f, folder: dir(f, 2) })),
  edges: ky.edges.filter((e) => !TEST.test(e.from)).map((e) => ({ from: e.from, to: e.to, typeOnly: e.typeOnly, line: e.line, text: e.text })),
  tests: [...ky.files].filter((f) => TEST.test(f)).length,
  folders: folderGraph(ky, 2),
};

// nest at 910b0c7 (isThenable refactor): folder graph, DSM, cycle clusters, impact of is-thenable.ts.
const nest = graph(snapshot(nestDir, "910b0c7", "head"));
const target = "packages/core/helpers/is-thenable.ts";
const hops: string[][] = []; let seen = new Set<string>();
for (let h = 1; h <= 4; h++) {
  const r = reverseReach([target], nest.edges, h); const layer = [...r].filter((f) => !seen.has(f)); seen = r; hops.push(layer.sort());
}
const clusters = sccs(nest.files, nest.edges).map((c) => ({ size: c.length, folders: [...new Set(c.map((f) => dir(f, 3)))].slice(0, 6), sample: c.slice(0, 4) }))
  .sort((a, b) => b.size - a.size);
const nestOut = {
  ref: "910b0c7", files: nest.files.size, edges: nest.edges.length,
  folders: folderGraph(nest, 2), core: folderGraph(nest, 3, "packages/core"),
  clusters,
  impact: { target, hops: hops.map((l) => ({ count: l.length, tests: l.filter((f) => TEST.test(f)).length, sample: l.filter((f) => !TEST.test(f)).slice(0, 12) })) },
};

const pick = (head: string) => diffs.find((d) => d.head === head);
console.log(JSON.stringify({ generatedFrom: "evidence/scripts/prototype-data.ts", ky: kyOut, nest: nestOut, diffs: { ky: pick("7f0137d"), nest: pick("7a81aed"), nestQuiet: pick("910b0c7") } }));
