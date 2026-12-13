/**
 * Replay labelled findings (docs/planning/evidence): runs the diff on the last N non-merge commits that touch
 * JavaScript or TypeScript, reachable from a fixture's pinned SHA, and writes one compact JSON line per commit.
 *
 * Usage: node --experimental-strip-types scripts/replay.ts <fixture> <N>
 * Output: docs/planning/evidence/raw/replay-<fixture>.jsonl (overwritten). Errors per commit are recorded, not fatal.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { runDiff } from "@code-compass/core";
import { jsPlugin } from "@code-compass/lang-js";

const ADDED_CAP = 200;
const root = path.resolve(import.meta.dirname, "..");
const fixtures: Record<string, { url: string; sha: string }> = JSON.parse(fs.readFileSync(path.join(root, "scripts/fixtures.json"), "utf8"));
const [name, countArg] = process.argv.slice(2);
const count = Number(countArg);
const fixture = name ? fixtures[name] : undefined;
if (!fixture || !Number.isInteger(count) || count < 1) throw new Error(`Usage: replay.ts <fixture> <N>. Fixtures: ${Object.keys(fixtures).join(", ")}`);

const repo = path.join(process.env.CC_FIXTURES ?? path.join(root, ".fixtures"), name!);
if (!fs.existsSync(path.join(repo, ".git"))) execFileSync("git", ["clone", "-q", "--filter=blob:none", "--no-checkout", fixture.url, repo], { stdio: "inherit" });
const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 });

const commits = git("log", "--no-merges", "--format=%H%x09%s", `-n${count}`, fixture.sha, "--",
  "*.ts", "*.tsx", "*.js", "*.mjs", "*.cjs", ":(exclude)*node_modules*")
  .split("\n").filter(Boolean).map((l) => { const i = l.indexOf("\t"); return { commit: l.slice(0, i), subject: l.slice(i + 1) }; });

const outFile = path.join(root, "docs/planning/evidence/raw", `replay-${name}.jsonl`);
fs.mkdirSync(path.dirname(outFile), { recursive: true });
const lines: string[] = [];
const edge = (e: { from: string; to: string }) => `${e.from}>${e.to}`;
let structural = 0;
let errors = 0;
const totals = { added: 0, removed: 0, cycles: 0, reversals: 0, areaEdges: 0, externalsAdded: 0, unresolved: 0, moved: 0, hubEdges: 0 };

for (const { commit, subject } of commits) {
  const t0 = performance.now();
  try {
    const r = runDiff({ cwd: repo, base: `${commit}^`, head: commit, plugins: [jsPlugin] });
    const record = {
      commit, subject, ms: Math.round(performance.now() - t0), structural: r.structural,
      addedTotal: r.added.length, added: r.added.slice(0, ADDED_CAP).map(edge), removed: r.removed.length,
      cycles: r.cycles.map((c) => ({ kind: c.kind, clusterSize: c.clusterSize, path: c.path })),
      reversals: r.reversals.map((x) => ({ edge: edge(x.edge), fromFolder: x.fromFolder, toFolder: x.toFolder, reverseCount: x.reverseEdges.length })),
      areaEdges: r.areaEdges.map((x) => ({ edge: edge(x.edge), fromFolder: x.fromFolder, toFolder: x.toFolder })),
      externalsAdded: r.externals.added.map((x) => ({ name: x.name, testOnly: x.testOnly })),
      unresolved: r.unresolved.map((u) => ({ from: u.from, specifier: u.specifier, reason: u.reason })),
      moved: r.moved.length,
      hubEdges: r.hubEdges.map((h) => ({ edge: edge(h.edge), fanIn: h.fanIn })),
      affectedTests: r.affectedTests.length,
    };
    lines.push(JSON.stringify(record));
    if (r.structural) structural++;
    totals.added += r.added.length; totals.removed += r.removed.length; totals.cycles += r.cycles.length; totals.reversals += r.reversals.length;
    totals.areaEdges += r.areaEdges.length; totals.externalsAdded += r.externals.added.length; totals.unresolved += r.unresolved.length;
    totals.moved += r.moved.length; totals.hubEdges += r.hubEdges.length;
  } catch (e) {
    errors++;
    lines.push(JSON.stringify({ commit, subject, ms: Math.round(performance.now() - t0), error: (e as Error).message.split("\n")[0] }));
  }
}
fs.writeFileSync(outFile, lines.length ? `${lines.join("\n")}\n` : "");
console.log(`${name}: ${commits.length} commits, ${structural} structural, ${errors} errors | ${Object.entries(totals).map(([k, v]) => `${k} ${v}`).join(", ")}`);
