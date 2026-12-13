import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import os from "node:os";
import { gitCommonDir, gitRefSnapshot, UsageError, workingTreeSnapshot } from "@code-compass/core";
import { removeLegacySnapshots } from "../src/snapshot.js";
import { commit, git, makeRepo, writeFiles } from "./helpers.js";

describe("workingTreeSnapshot", () => {
  it("lists tracked and untracked files but not ignored ones", () => {
    const { dir } = makeRepo({ ".gitignore": "dist/\n", "src/a.ts": "export const a = 1;\n" });
    writeFiles(dir, { "src/new.ts": "export {};\n", "dist/out.js": "x" });
    const snap = workingTreeSnapshot(dir);
    expect(snap.files).toEqual([".gitignore", "src/a.ts", "src/new.ts"]);
    expect(snap.read("src/new.ts")).toBe("export {};\n");
  });

  it("drops deleted files, AppleDouble files, node_modules and oversized files", () => {
    const { dir } = makeRepo({ "a.ts": "1", "b.ts": "2", "._a.ts": "junk", "node_modules/x/index.js": "x", "big.ts": "x".repeat(2_000_001) });
    fs.rmSync(path.join(dir, "b.ts"));
    expect(workingTreeSnapshot(dir).files).toEqual(["a.ts"]);
  });

  it("never follows symlinks, so no file outside the repository is read", () => {
    const { dir } = makeRepo({ "a.ts": "1" });
    fs.symlinkSync("/etc/hosts", path.join(dir, "hosts.ts"));
    const snap = workingTreeSnapshot(dir);
    expect(snap.files).toEqual(["a.ts"]);
    expect(snap.read("hosts.ts")).toBeNull();
  });

  it("returns null for binary content", () => {
    const { dir } = makeRepo({ "a.ts": "1", "bin.js": "ab\u0000cd" });
    expect(workingTreeSnapshot(dir).read("bin.js")).toBeNull();
  });
});

describe("gitRefSnapshot", () => {
  it("shows the files as they were at a commit, without touching the working tree", () => {
    const { dir, first } = makeRepo({ "src/a.ts": "old\n" });
    commit(dir, { "src/a.ts": "new\n", "src/b.ts": "b\n" });
    const snap = gitRefSnapshot(dir, first, "base");
    expect(snap.files).toEqual(["src/a.ts"]);
    expect(snap.read("src/a.ts")).toBe("old\n");
    expect(fs.readFileSync(path.join(dir, "src/a.ts"), "utf8")).toBe("new\n");
  });

  it("reuses its checkout when asked for another commit", () => {
    const { dir, first } = makeRepo({ "a.ts": "1" });
    const second = commit(dir, { "a.ts": "2" });
    const one = gitRefSnapshot(dir, first, "base");
    one.dispose?.();
    const two = gitRefSnapshot(dir, second, "base");
    expect(two.root).toBe(one.root);
    expect(two.read("a.ts")).toBe("2");
  });

  it("survives an LFS filter whose binary is not installed", () => {
    const { dir, first } = makeRepo({ ".gitattributes": "*.bin filter=lfs diff=lfs merge=lfs -text\n", "a.bin": "payload\n", "a.ts": "1" });
    const second = commit(dir, { "a.ts": "2" });
    git(dir, "config", "filter.lfs.process", "definitely-not-installed-lfs filter-process");
    git(dir, "config", "filter.lfs.smudge", "definitely-not-installed-lfs smudge -- %f");
    git(dir, "config", "filter.lfs.required", "true");
    const one = gitRefSnapshot(dir, first, "base");
    expect(one.files).toContain("a.ts");
    one.dispose?.();
    expect(gitRefSnapshot(dir, second, "base").read("a.ts")).toBe("2");
  });

  it("recovers when the repository was re-created at the same path", () => {
    const { dir, first } = makeRepo({ "a.ts": "1" });
    gitRefSnapshot(dir, first, "base").dispose?.();
    for (const e of fs.readdirSync(dir)) fs.rmSync(path.join(dir, e), { recursive: true, force: true });
    git(dir, "init", "-q", "-b", "main");
    const again = commit(dir, { "b.ts": "2" });
    expect(gitRefSnapshot(dir, again, "base").files).toEqual(["b.ts"]);
  });

  it("serialises runs on one slot with a lock, and takes over locks of dead processes", () => {
    const { dir, first } = makeRepo({ "a.ts": "1" });
    process.env.CODE_COMPASS_LOCK_TIMEOUT_MS = "200";
    try {
      const held = gitRefSnapshot(dir, first, "base");
      expect(() => gitRefSnapshot(dir, first, "base")).toThrow(UsageError);
      held.dispose!();
      const again = gitRefSnapshot(dir, first, "base");
      again.dispose!();
      fs.writeFileSync(`${again.root}.lock`, JSON.stringify({ pid: 999999, host: os.hostname(), started: Date.now(), token: "dead" }));
      gitRefSnapshot(dir, first, "base").dispose!();
      expect(fs.existsSync(`${again.root}.lock`)).toBe(false);
    } finally {
      delete process.env.CODE_COMPASS_LOCK_TIMEOUT_MS;
    }
  });

  it("removes worktrees left by earlier versions inside the git directory", () => {
    const { dir, first } = makeRepo({ "a.ts": "1" });
    const legacy = path.join(gitCommonDir(dir), "code-compass", "snapshots", "base");
    fs.mkdirSync(path.dirname(legacy), { recursive: true });
    git(dir, "worktree", "add", "-q", "--detach", legacy, first);
    gitRefSnapshot(dir, first, "base").dispose?.();
    expect(fs.existsSync(path.join(gitCommonDir(dir), "code-compass", "snapshots"))).toBe(false);
    expect(git(dir, "worktree", "list")).not.toContain("code-compass/snapshots");
    fs.mkdirSync(legacy, { recursive: true });
    gitRefSnapshot(dir, first, "base").dispose?.();
    expect(fs.existsSync(legacy)).toBe(true); // cleaned once per repository
  });

  it("keeps its checkout out of the repository's status", () => {
    const { dir, first } = makeRepo({ "a.ts": "1" });
    gitRefSnapshot(dir, first, "base");
    expect(workingTreeSnapshot(dir).files).toEqual(["a.ts"]);
  });

  it("checks out outside the repository, so tools that walk up to find config never see the working tree", () => {
    const { dir, first } = makeRepo({ "a.ts": "1" });
    const snap = gitRefSnapshot(dir, first, "base");
    expect(path.relative(dir, snap.root).startsWith("..")).toBe(true);
    expect(snap.root.startsWith(fs.realpathSync(process.env.CODE_COMPASS_CACHE!))).toBe(true);
  });

  it.skipIf(process.platform === "win32")("runs no git hooks when creating or reusing a checkout", () => {
    const marker = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-hook-"))), "ran");
    const { dir, first } = makeRepo({ "a.ts": "1" });
    const second = commit(dir, { "a.ts": "2" });
    git(dir, "config", "core.hooksPath", "hooks");
    writeFiles(dir, { "hooks/post-checkout": `#!/bin/sh\ntouch "${marker}"\n` });
    fs.chmodSync(path.join(dir, "hooks/post-checkout"), 0o755);
    gitRefSnapshot(dir, first, "base").dispose?.();
    gitRefSnapshot(dir, second, "base");
    expect(fs.existsSync(marker)).toBe(false);
  });

  it("fails clearly for an unknown ref", () => {
    const { dir } = makeRepo({ "a.ts": "1" });
    expect(() => gitRefSnapshot(dir, "no-such-ref", "base")).toThrow(/Unknown git ref "no-such-ref"/);
  });
});

describe("removeLegacySnapshots", () => {
  const setup = () => {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-legacy-")));
    const commonDir = path.join(dir, "git");
    fs.mkdirSync(path.join(commonDir, "code-compass", "snapshots", "base"), { recursive: true });
    return { dir, commonDir, marker: path.join(dir, "marker") };
  };

  it("writes the marker only after the cleanup succeeded", () => {
    const { dir, commonDir, marker } = setup();
    expect(() =>
      removeLegacySnapshots(dir, commonDir, marker, () => {
        throw new Error("EBUSY");
      }),
    ).not.toThrow();
    expect(fs.existsSync(marker)).toBe(false);
    removeLegacySnapshots(dir, commonDir, marker);
    expect(fs.existsSync(marker)).toBe(true);
    expect(fs.existsSync(path.join(commonDir, "code-compass"))).toBe(false);
  });

  it("treats a missing legacy directory as done", () => {
    const { dir, marker } = setup();
    expect(() => removeLegacySnapshots(dir, path.join(dir, "nowhere"), marker)).not.toThrow();
    expect(fs.existsSync(marker)).toBe(true);
  });
});
