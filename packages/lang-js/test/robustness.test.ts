import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { buildModuleGraph, gitRefSnapshot, MAX_FILE_BYTES, runCheck, runDiff, UsageError, workingTreeSnapshot } from "@code-compass/core";
import { run } from "../../cli/src/main.js";
import { jsPlugin } from "../src/index.js";
import { commit, git, makeRepo, writeFiles } from "../../core/test/helpers.js";

const plugins = [jsPlugin];
const pair = (es: Array<{ from: string; to: string }>) => es.map((e) => `${e.from}>${e.to}`);

function cli(cwd: string, ...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, { cwd, env: {}, isTTY: false, stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) });
  return { code, stdout, stderr };
}

function thrown(fn: () => unknown): unknown {
  try {
    fn();
  } catch (e) {
    return e;
  }
  return undefined;
}

const stripTiming = (r: unknown) =>
  JSON.stringify(r, (k, v) => (k === "ms" ? undefined : v));

const emptyRepo = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-test-")));
  git(dir, "init", "-q", "-b", "main");
  return dir;
};

describe("robustness", () => {
  it("1. extracts imports from a file starting with a UTF-8 BOM", () => {
    const { dir } = makeRepo({ "a.ts": "﻿import { b } from './b';\nconsole.log(b);\n", "b.ts": "export const b = 1;\n" });
    const g = buildModuleGraph(workingTreeSnapshot(dir), plugins);
    expect(g.parseErrors).toEqual([]);
    expect(g.edges).toHaveLength(1);
    expect(g.edges[0]).toMatchObject({ from: "a.ts", to: "b.ts" });
    expect(g.edges[0]!.span.line).toBe(1);
  });

  it("2. handles CRLF line endings with correct span lines", () => {
    const src = "// header\r\nimport { b } from './b';\r\n\r\nimport { c } from './c';\r\nconsole.log(b, c);\r\n";
    const { dir } = makeRepo({ "a.ts": src, "b.ts": "export const b = 1;\r\n", "c.ts": "export const c = 1;\r\n" });
    const g = buildModuleGraph(workingTreeSnapshot(dir), plugins);
    expect(g.parseErrors).toEqual([]);
    expect(g.edges.map((e) => [e.to, e.span.line])).toEqual([["b.ts", 2], ["c.ts", 4]]);
  });

  it("3. reports a syntax error, keeps analysing other files", () => {
    const { dir } = makeRepo({
      "bad.ts": "import { b } from './b';\nconst = ;\nfunction (((\n",
      "ok.ts": "import { b } from './b';\nconsole.log(b);\n",
      "b.ts": "export const b = 1;\n",
    });
    const g = buildModuleGraph(workingTreeSnapshot(dir), plugins);
    expect(g.parseErrors.map((p) => p.file)).toEqual(["bad.ts"]);
    expect(g.parseErrors[0]!.messages.length).toBeGreaterThan(0);
    expect(g.edges.filter((e) => e.from === "ok.ts").map((e) => e.to)).toEqual(["b.ts"]);
    expect(g.modules).toContain("bad.ts");
    expect(g.edges.filter((e) => e.from === "bad.ts").map((e) => e.to)).toEqual(["b.ts"]);
  });

  it("4. skips files over MAX_FILE_BYTES and binary files with a .js extension", () => {
    const big = `import './a';\n${"//".padEnd(MAX_FILE_BYTES, "x")}\n`;
    const { dir } = makeRepo({ "a.js": "export {};\n", "big.js": big, "bin.js": "import './a';\u0000\u0001\u0002" });
    const snap = workingTreeSnapshot(dir);
    expect(snap.files).not.toContain("big.js");
    expect(snap.read("bin.js")).toBeNull();
    const g = buildModuleGraph(snap, plugins);
    expect(g.edges).toEqual([]);
    expect(g.parseErrors).toEqual([]);
    expect(runCheck({ cwd: dir, plugins }).parseErrors).toEqual([]);
  });

  it.skipIf(process.platform === "win32")("5. never follows symlinks inside or outside the repository", () => {
    const outside = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-outside-")));
    fs.writeFileSync(path.join(outside, "secret.js"), "import './x';\n");
    const { dir } = makeRepo({ "a.js": "import './link-in';\nimport './link-out';\n", "real.js": "export {};\n" });
    fs.symlinkSync("real.js", path.join(dir, "link-in.js"));
    fs.symlinkSync(path.join(outside, "secret.js"), path.join(dir, "link-out.js"));
    fs.symlinkSync(outside, path.join(dir, "linkdir"));
    for (const snap of [workingTreeSnapshot(dir), (git(dir, "add", "-A"), commit(dir, {}), gitRefSnapshot(dir, "HEAD", "head"))]) {
      expect(snap.files).toEqual(["a.js", "real.js"]);
      expect(snap.read("link-in.js")).toBeNull();
      expect(snap.read("link-out.js")).toBeNull();
      const g = buildModuleGraph(snap, plugins);
      expect(g.modules).toEqual(["a.js", "real.js"]);
      expect(g.edges.map((e) => e.to)).not.toContain("link-out.js");
      expect(g.edges.map((e) => e.to)).not.toContain("link-in.js");
    }
  });

  it("6. ignores a git submodule entry in working tree and ref snapshots", () => {
    const sub = makeRepo({ "lib.js": "export const l = 1;\n" });
    const { dir } = makeRepo({ "a.js": "import './sub/lib.js';\n" });
    git(dir, "-c", "protocol.file.allow=always", "submodule", "add", "-q", sub.dir, "sub");
    commit(dir, {}, "add submodule");
    const gitlink = git(dir, "ls-files", "-s", "sub");
    expect(gitlink).toMatch(/^160000/);
    for (const snap of [workingTreeSnapshot(dir), gitRefSnapshot(dir, "HEAD", "head")]) {
      expect(snap.files.some((f) => f === "sub" || f.startsWith("sub/"))).toBe(false);
      expect(() => buildModuleGraph(snap, plugins)).not.toThrow();
    }
    const gitlinkOnly = makeRepo({ "a.js": "export {};\n" });
    git(gitlinkOnly.dir, "update-index", "--add", "--cacheinfo", `160000,${sub.first},ghost`);
    git(gitlinkOnly.dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "gitlink");
    for (const snap of [workingTreeSnapshot(gitlinkOnly.dir), gitRefSnapshot(gitlinkOnly.dir, "HEAD", "head")]) {
      expect(snap.files).toEqual(["a.js"]);
      expect(buildModuleGraph(snap, plugins).modules).toEqual(["a.js"]);
    }
  });

  it("7. parses an LFS pointer file as plain text without crashing", () => {
    const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:4d7a214614ab2935c943f9e0ff69d22eadbb8f32b1258daaa5e2ca24d17e2393\nsize 123\n";
    const { dir } = makeRepo({ "big.js": pointer, "a.js": "export {};\n" });
    const snap = workingTreeSnapshot(dir);
    expect(snap.read("big.js")).toBe(pointer);
    const g = buildModuleGraph(snap, plugins);
    expect(g.modules).toContain("big.js");
    expect(g.edges).toEqual([]);
    expect(() => buildModuleGraph(gitRefSnapshot(dir, "HEAD", "head"), plugins)).not.toThrow();
  });

  it("8. resolves unicode and space paths exactly, in working tree and git-ref snapshots", () => {
    const { dir } = makeRepo({
      "src/ünï cödé/a b.ts": "import { c } from './c d';\nconsole.log(c);\n",
      "src/ünï cödé/c d.ts": "export const c = 1;\n",
    });
    for (const snap of [workingTreeSnapshot(dir), gitRefSnapshot(dir, "HEAD", "head")]) {
      expect(snap.files).toEqual(["src/ünï cödé/a b.ts", "src/ünï cödé/c d.ts"]);
      const g = buildModuleGraph(snap, plugins);
      expect(g.unresolved).toEqual([]);
      expect(pair(g.edges)).toEqual(["src/ünï cödé/a b.ts>src/ünï cödé/c d.ts"]);
    }
  });

  it("9. an empty repository gives a clear error or an empty result, never exit 3", () => {
    const dir = emptyRepo();
    const check = thrown(() => runCheck({ cwd: dir, plugins }));
    if (check !== undefined) {
      expect(check).toBeInstanceOf(UsageError);
      expect((check as Error).message.length).toBeGreaterThan(10);
    } else {
      expect(runCheck({ cwd: dir, plugins }).stats.modules).toBe(0);
    }
    const diff = thrown(() => runDiff({ cwd: dir, base: "main", plugins }));
    expect(diff).toBeInstanceOf(UsageError);
    expect(cli(dir, "diff", "--base", "main").code).toBe(2);
    expect(cli(dir, "diff").code).toBe(2);
    expect(cli(dir, "check").code).not.toBe(3);
  });

  it("10. runDiff works on a detached HEAD with an explicit base", () => {
    const { dir, first } = makeRepo({ "a.ts": "export {};\n", "b.ts": "export {};\n" });
    const second = commit(dir, { "a.ts": "import './b';\n" });
    git(dir, "checkout", "-q", "--detach", second);
    const r = runDiff({ cwd: dir, base: first, plugins });
    expect(pair(r.added)).toEqual(["a.ts>b.ts"]);
    const r2 = runDiff({ cwd: dir, base: "main", head: "HEAD", plugins });
    expect(r2.head.commit).toBe(second);
    expect(cli(dir, "diff", "--base", first).code).toBe(0);
  });

  it("11. a shallow clone without the merge-base fails with a UsageError mentioning fetch-depth: 0", () => {
    const origin = makeRepo({ "a.ts": "export {};\n" });
    git(origin.dir, "checkout", "-q", "-b", "feature");
    commit(origin.dir, { "f.ts": "export {};\n" });
    commit(origin.dir, { "f.ts": "export const f = 1;\n" });
    git(origin.dir, "checkout", "-q", "main");
    commit(origin.dir, { "m.ts": "export {};\n" });
    commit(origin.dir, { "m.ts": "export const m = 1;\n" });
    const parent = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-clone-")));
    const dir = path.join(parent, "clone");
    execFileSync("git", ["clone", "-q", "--depth", "1", "--no-single-branch", `file://${origin.dir}`, dir], { stdio: "ignore" });
    expect(git(dir, "rev-parse", "--is-shallow-repository").trim()).toBe("true");
    const err = thrown(() => runDiff({ cwd: dir, base: "origin/main", head: "origin/feature", plugins }));
    expect(err).toBeInstanceOf(UsageError);
    expect((err as UsageError).hint).toContain("fetch-depth: 0");
    const out = cli(dir, "diff", "--base", "origin/main", "--head", "origin/feature");
    expect(out.code).toBe(2);
    expect(out.stderr).toContain("fetch-depth: 0");
  });

  describe("determinism", () => {
    const repo = () => {
      const { dir, first } = makeRepo({
        "src/a.ts": "import { b } from './b';\nimport z from 'zod';\nconsole.log(b, z);\n",
        "src/b.ts": "export const b = 1;\n",
        "src/c.ts": "export const c = 1;\n",
      });
      commit(dir, { "src/a.ts": "import { b } from './b';\nimport { c } from './c';\nimport './missing';\nconsole.log(b, c);\n", "src/d.ts": "import './a';\n" });
      return { dir, first };
    };

    it("12a. two runDiff runs are byte-identical apart from timings", () => {
      const { dir, first } = repo();
      const one = stripTiming(runDiff({ cwd: dir, base: first, head: "HEAD", plugins }));
      const two = stripTiming(runDiff({ cwd: dir, base: first, head: "HEAD", plugins }));
      expect(two).toBe(one);
      expect(JSON.parse(one).added.length).toBeGreaterThan(0);
      writeFiles(dir, { "src/e.ts": "import './a';\n" });
      expect(stripTiming(runDiff({ cwd: dir, base: first, plugins }))).toBe(stripTiming(runDiff({ cwd: dir, base: first, plugins })));
    });

    it("12b. a reused snapshot slot gives the same graph as a fresh one", () => {
      const { dir, first } = repo();
      const one = gitRefSnapshot(dir, first, "base");
      const fresh = buildModuleGraph(one, plugins);
      one.dispose?.();
      gitRefSnapshot(dir, "HEAD", "base").dispose?.();
      const two = gitRefSnapshot(dir, first, "base");
      const reused = buildModuleGraph(two, plugins);
      two.dispose?.();
      expect(stripTiming({ ...fresh, facts: undefined })).toBe(stripTiming({ ...reused, facts: undefined }));
    });

    it("12c. buildModuleGraph twice on one snapshot yields identical results", () => {
      const { dir } = repo();
      const snap = workingTreeSnapshot(dir);
      const a = buildModuleGraph(snap, plugins);
      const b = buildModuleGraph(snap, plugins);
      expect(b.edges).toEqual(a.edges);
      expect(b.externals).toEqual(a.externals);
      expect(b.unresolved).toEqual(a.unresolved);
      expect(a.externals.length + a.unresolved.length).toBeGreaterThan(0);
    });
  });
});
