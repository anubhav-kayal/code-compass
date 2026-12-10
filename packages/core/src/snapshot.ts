import fs from "node:fs";
import path from "node:path";
import { gitCommonDir, repoRoot, resolveCommit, runGit } from "./git.js";

/** Files above this size are skipped: they are almost always generated or vendored. */
export const MAX_FILE_BYTES = 2_000_000;

/**
 * The source files of a repository at one point in time. `root` is a real directory on disk (the working
 * tree, or a detached worktree for a commit), because module resolution needs a filesystem.
 */
export interface Snapshot {
  label: string;
  root: string;
  /** The commit, or null for the working tree. */
  commit: string | null;
  /** Repository-relative POSIX paths, sorted. */
  files: string[];
  /** File content as UTF-8, or null for binary, missing, symlinked or oversized files. */
  read(file: string): string | null;
}

function usable(root: string, rel: string): boolean {
  if (path.posix.basename(rel).startsWith("._")) return false; // macOS AppleDouble metadata
  if (rel.split("/").includes("node_modules")) return false;
  try {
    const st = fs.lstatSync(path.join(root, rel));
    return st.isFile() && st.size <= MAX_FILE_BYTES; // symlinks are never followed
  } catch {
    return false; // deleted in the working tree
  }
}

function makeSnapshot(label: string, root: string, commit: string | null, listed: string[]): Snapshot {
  const files = [...new Set(listed)].filter((f) => usable(root, f)).sort();
  const known = new Set(files);
  return {
    label,
    root,
    commit,
    files,
    read(file) {
      if (!known.has(file)) return null;
      const text = fs.readFileSync(path.join(root, file), "utf8");
      return text.includes("\u0000") ? null : text;
    },
  };
}

const lsFiles = (dir: string, extra: string[]) => runGit(dir, ["ls-files", "-z", ...extra]).split("\0").filter(Boolean);

/** Tracked plus untracked-but-not-ignored files of the working tree, as they are on disk now. */
export function workingTreeSnapshot(cwd: string): Snapshot {
  const root = repoRoot(cwd);
  return makeSnapshot("working tree", root, null, lsFiles(root, ["--cached", "--others", "--exclude-standard"]));
}

/**
 * The files of a commit, checked out into a reusable detached worktree under `.git/code-compass/`, so the
 * user's working tree and `git status` are never touched. `slot` names the worktree (e.g. "base").
 */
export function gitRefSnapshot(cwd: string, ref: string, slot: string): Snapshot {
  const root = repoRoot(cwd);
  const commit = resolveCommit(root, ref);
  const dir = path.join(gitCommonDir(root), "code-compass", "snapshots", slot);
  if (fs.existsSync(path.join(dir, ".git"))) {
    runGit(dir, ["checkout", "-q", "--detach", "--force", commit]);
  } else {
    fs.rmSync(dir, { recursive: true, force: true });
    runGit(root, ["worktree", "prune"]);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    runGit(root, ["worktree", "add", "-q", "--detach", "--force", dir, commit]);
  }
  return makeSnapshot(ref, fs.realpathSync(dir), commit, lsFiles(dir, []));
}
