import { describe, expect, it } from "vitest";
import { defaultBaseRef, runCheck, runDiff } from "@code-compass/core";
import { commit, fakePlugin, git, makeRepo, writeFiles } from "./helpers.js";

const plugins = [fakePlugin];
const edges = (es: Array<{ from: string; to: string }>) => es.map((e) => `${e.from}>${e.to}`);

describe("runDiff", () => {
  it("compares a branch against its merge-base, so later changes on the base branch are not counted", () => {
    const { dir } = makeRepo({ "a.src": "", "b.src": "", "c.src": "" });
    git(dir, "checkout", "-q", "-b", "feature");
    commit(dir, { "a.src": "import ./b" });
    git(dir, "checkout", "-q", "main");
    commit(dir, { "c.src": "import ./a" });
    const r = runDiff({ cwd: dir, base: "main", head: "feature", plugins });
    expect(edges(r.added)).toEqual(["a.src>b.src"]);
    expect(r.base.commit).toBe(git(dir, "merge-base", "main", "feature").trim());
    expect(r.head).toMatchObject({ ref: "feature", commit: git(dir, "rev-parse", "feature").trim() });
    expect(r.changedFiles).toEqual(["a.src"]);
  });

  it("diffs the working tree, untracked files included, when no head is given", () => {
    const { dir } = makeRepo({ "a.src": "", "b.src": "" });
    writeFiles(dir, { "a.src": "import ./b\nimport ./n", "n.src": "import pkg:zod" });
    const r = runDiff({ cwd: dir, base: "main", plugins });
    expect(edges(r.added)).toEqual(["a.src>b.src", "a.src>n.src"]);
    expect(r.externals.added.map((x) => x.name)).toEqual(["zod"]);
    expect(r.head).toEqual({ ref: "WORKTREE", commit: null });
    expect(r.changedFiles).toEqual(["a.src", "n.src"]);
    expect(r.structural).toBe(true);
  });

  it("reports nothing structural for a change that only edits code", () => {
    const { dir } = makeRepo({ "a.src": "import ./b", "b.src": "" });
    writeFiles(dir, { "b.src": "just code" });
    expect(runDiff({ cwd: dir, base: "main", plugins }).structural).toBe(false);
  });

  it("treats a committed move as a move, not as removed and added edges", () => {
    const { dir, first } = makeRepo({ "a.src": "import ./b", "b.src": "", "c.src": "import ./b" });
    git(dir, "mv", "b.src", "d.src");
    commit(dir, { "a.src": "import ./d", "c.src": "import ./d" });
    const r = runDiff({ cwd: dir, base: first, head: "HEAD", plugins });
    expect(r.moved).toEqual([{ from: "b.src", to: "d.src" }]);
    expect(r.added).toEqual([]);
    expect(r.removed).toEqual([]);
  });

  it("fails clearly when the base ref does not exist", () => {
    const { dir } = makeRepo({ "a.src": "" });
    expect(() => runDiff({ cwd: dir, base: "nope", plugins })).toThrow(/Unknown git ref "nope"/);
  });
});

describe("defaultBaseRef", () => {
  it("prefers the remote default branch, then main, then master", () => {
    const { dir } = makeRepo({ "a.src": "" });
    expect(defaultBaseRef(dir)).toBe("main");
    git(dir, "branch", "-m", "main", "master");
    expect(defaultBaseRef(dir)).toBe("master");
    git(dir, "update-ref", "refs/remotes/origin/trunk", "HEAD");
    git(dir, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    expect(defaultBaseRef(dir)).toBe("origin/trunk");
  });
});

describe("runCheck", () => {
  it("summarises one snapshot: cycles, unresolved imports and parse errors", () => {
    const { dir } = makeRepo({ "a.src": "import ./b", "b.src": "import ./a\nimport ./gone", "c.src": "!!" });
    const r = runCheck({ cwd: dir, plugins });
    expect(r.cycles).toEqual([["a.src", "b.src"]]);
    expect(r.unresolved.map((u) => u.specifier)).toEqual(["./gone"]);
    expect(r.parseErrors.map((p) => p.file)).toEqual(["c.src"]);
    expect(r.stats.modules).toBe(3);
  });
});
