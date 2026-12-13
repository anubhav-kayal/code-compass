import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LanguagePlugin } from "@code-compass/core";

export const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" } });

/** Write files (null deletes) into `dir`, creating folders as needed. */
export function writeFiles(dir: string, files: Record<string, string | null>) {
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    if (content === null) fs.rmSync(abs, { force: true });
    else {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
    }
  }
}

/** Commit `files` on top of the current HEAD and return the new commit's SHA. */
export function commit(dir: string, files: Record<string, string | null>, message = "change"): string {
  writeFiles(dir, files);
  git(dir, "add", "-A");
  git(dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", message);
  return git(dir, "rev-parse", "HEAD").trim();
}

/** A fresh repository with one commit. Lives in the OS temp dir (realpath, so macOS /var symlinks resolve). */
export function makeRepo(files: Record<string, string | null>): { dir: string; first: string } {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-test-")));
  git(dir, "init", "-q", "-b", "main");
  return { dir, first: commit(dir, files, "initial") };
}

/** Files hold lines like `import ./b` or `import type ./b`; the resolver understands ./name, pkg:name and asset:name. */
export const fakePlugin: LanguagePlugin = {
  id: "fake",
  version: "1",
  matches: (f) => f.endsWith(".src"),
  extract(_file, source) {
    const imports = source.split("\n").flatMap((line, i) => {
      const m = /^import (type )?(\S+)$/.exec(line);
      return m ? [{ specifier: m[2]!, kind: "static" as const, names: ["x"], typeOnly: !!m[1], span: { line: i + 1, column: 1, text: line } }] : [];
    });
    return { imports, reexports: [], exports: [], parseErrors: source.includes("!!") ? ["unexpected !!"] : [] };
  },
  createResolver: (ctx) => (_from, spec) => {
    if (spec.startsWith("pkg:")) return { kind: "external", name: spec.slice(4) };
    if (spec.startsWith("asset:")) return { kind: "asset", path: spec.slice(6) };
    const file = `${spec.slice(2)}.src`;
    return ctx.files.has(file) ? { kind: "internal", path: file } : { kind: "unresolved", reason: "no such file" };
  },
};
