#!/usr/bin/env node
/**
 * End-to-end measurement of the CURRENT Code Compass stack (Express API on :4000,
 * MongoDB/Neo4j/Redis from docker-compose, Ollama). Usage:
 *
 *   node docs/planning/evidence/scripts/e2e-measure.mjs <github-url> [--reindex] [--delete] [--chat]
 *
 * Records: per-stage wall time (from IndexJob progress transitions), API-server RSS,
 * Mongo chunk counts, Neo4j node/edge counts, query latencies, and — optionally —
 * the reindex-duplication and delete-orphan behaviour. Appends JSON lines to
 * docs/planning/evidence/raw/e2e-results.jsonl.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const API = "http://localhost:4000/api";
const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../raw/e2e-results.jsonl");
const [url, ...flags] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(method, p, body) {
  const t0 = performance.now();
  const res = await fetch(API + p, { method, headers: { "content-type": "application/json" }, body: body && JSON.stringify(body) });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, ms: Math.round(performance.now() - t0), json };
}

function serverPid() {
  const out = execFileSync("pgrep", ["-f", "src/app.ts"]).toString().trim().split("\n");
  // tsx spawns a child node process; take the one with the largest RSS
  return out.map((p) => [p, rss(p)]).sort((a, b) => b[1] - a[1])[0][0];
}
function rss(pid) {
  try { return parseInt(execFileSync("ps", ["-o", "rss=", "-p", String(pid)]).toString().trim(), 10) || 0; } catch { return 0; }
}
// NOTE: if a host mongod already listens on 127.0.0.1:27017 it shadows the docker one; start the API with
// MONGODB_URI pointing at the container and set MONGO_URI here to the same value.
const MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/code-compass";
const mongo = (js) => execFileSync("mongosh", [MONGO_URI, "--quiet", "--eval", js]).toString().trim();
const cypher = (q) => execFileSync("docker", ["exec", "code-compass-neo4j", "cypher-shell", "-u", "neo4j", "-p", "password", "--format", "plain", q]).toString().trim().split("\n").slice(1).join(" ");

function counts(repoId) {
  return {
    chunks: +mongo(`db.chunks.countDocuments({repoId: ObjectId("${repoId}")})`),
    distinctChunkKeys: +mongo(`db.chunks.aggregate([{$match:{repoId:ObjectId("${repoId}")}},{$group:{_id:{f:"$filePath",s:"$startLine",e:"$endLine"}}},{$count:"n"}]).toArray()[0]?.n ?? 0`),
    indexJobs: +mongo(`db.indexjobs.countDocuments({repoId: ObjectId("${repoId}")})`),
    neo4jNodes: +cypher(`MATCH (n {repoId: "${repoId}"}) RETURN count(n)`),
    neo4jByLabel: cypher(`MATCH (n {repoId: "${repoId}"}) WITH labels(n)[0] AS l, count(*) AS c RETURN l + ':' + c`),
    neo4jEdgesByType: cypher(`MATCH (a {repoId: "${repoId}"})-[r]->() WITH type(r) AS t, count(*) AS c RETURN t + ':' + c`),
  };
}

async function indexAndWait(label, start) {
  const pid = serverPid();
  let peak = rss(pid), lastProgress = -1;
  const t0 = Date.now(), transitions = [];
  const { json } = await start();
  const repoId = json.data?.repoId;
  if (!repoId) throw new Error("index request failed: " + JSON.stringify(json));
  for (;;) {
    await sleep(1000);
    peak = Math.max(peak, rss(pid));
    const { json: s } = await api("GET", `/repos/${repoId}/stats`);
    const job = s.data?.lastJob, repo = s.data?.repo;
    if (job && job.progress !== lastProgress) { transitions.push({ progress: job.progress, atMs: Date.now() - t0 }); lastProgress = job.progress; }
    if (repo?.status === "ready" || repo?.status === "failed") {
      return { label, repoId, status: repo.status, error: repo.error, totalMs: Date.now() - t0, transitions, peakRssMB: Math.round(peak / 1024), totalFiles: repo.totalFiles, totalChunks: repo.totalChunks };
    }
    if (Date.now() - t0 > 90 * 60 * 1000) return { label, repoId, status: "timeout", totalMs: Date.now() - t0, transitions };
  }
}

async function queries(repoId) {
  const q = {};
  for (const [name, p] of [
    ["search_code", `/search?q=${encodeURIComponent("handle request error")}&repoId=${repoId}&type=code`],
    ["search_symbol", `/search?q=router&repoId=${repoId}&type=symbol`],
    ["search_file", `/search?q=index&repoId=${repoId}&type=file`],
    ["graph_repo", `/graph/repo?repoId=${repoId}`],
    ["graph_architecture", `/graph/architecture?repoId=${repoId}`],
  ]) {
    const r = await api("GET", p);
    const d = r.json.data;
    q[name] = { status: r.status, ms: r.ms, items: Array.isArray(d) ? d.length : d?.nodes ? `${d.nodes.length} nodes/${d.edges.length} edges` : typeof d === "string" ? `${d.length} chars` : null };
    if (name === "graph_repo" && d?.nodes) {
      const ids = new Set(d.nodes.map((n) => n.id));
      q[name].danglingEdges = d.edges.filter((e) => !ids.has(e.from) || !ids.has(e.to)).length;
      q[name].nodeTypes = d.nodes.reduce((m, n) => ((m[n.type] = (m[n.type] || 0) + 1), m), {});
    }
  }
  return q;
}

const CHAT_QUESTIONS = [
  "What is the entry point of this project and what does it export?",
  "How is error handling implemented? Cite files and line numbers.",
  "Which function handles routing or command dispatch, and what calls it?",
  "Summarize the architecture: main modules and how they depend on each other.",
  "What tests exist for the core module?",
];

async function chat(repoId) {
  const out = [];
  for (const message of CHAT_QUESTIONS) {
    const r = await api("POST", "/chat", { repoId, message });
    const d = r.json.data || {};
    out.push({ question: message, status: r.status, ms: r.ms, promptTokens: d.usage?.promptTokens, sources: (d.sources || []).map((s) => `${s.filePath}:${s.startLine}-${s.endLine}`).slice(0, 5), answer: (d.message || r.json.error || "").slice(0, 1200) });
  }
  return out;
}

const record = { url, at: new Date().toISOString() };
// `--existing <repoId>`: skip indexing and only run chat/queries against an already indexed repo.
const existing = flags.includes("--existing") ? flags[flags.indexOf("--existing") + 1] : null;
record.index = existing ? { label: "existing", repoId: existing, status: "ready" } : await indexAndWait("initial", () => api("POST", "/repos", { githubUrl: url }));
const repoId = record.index.repoId;
record.afterIndex = counts(repoId);
if (record.index.status === "ready") record.queries = await queries(repoId);
if (flags.includes("--chat") && record.index.status === "ready") record.chat = await chat(repoId);
if (flags.includes("--reindex")) {
  record.reindex = await indexAndWait("reindex", () => api("POST", `/repos/${repoId}/reindex`));
  record.afterReindex = counts(repoId);
}
if (flags.includes("--delete")) {
  record.delete = (await api("DELETE", `/repos/${repoId}`)).status;
  record.afterDelete = counts(repoId);
}
fs.appendFileSync(OUT, JSON.stringify(record) + "\n");
console.log(JSON.stringify({ url, index: record.index, afterIndex: record.afterIndex, reindex: record.afterReindex, afterDelete: record.afterDelete }, null, 1));
