import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { gitCommonDir, repoRoot, resolveCommit, runGit, UsageError } from "./git.js";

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
  /** Releases what the snapshot holds (the snapshot slot's lock). Safe to call more than once. */
  dispose?(): void;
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

/** Per-user cache root: CODE_COMPASS_CACHE, else the platform's conventional cache directory. */
function cacheRoot(): string {
  const env = process.env;
  if (env.CODE_COMPASS_CACHE) return path.resolve(env.CODE_COMPASS_CACHE);
  if (process.platform === "win32") return path.join(env.LOCALAPPDATA ?? path.join(os.homedir(), "AppData", "Local"), "code-compass");
  if (process.platform === "darwin") return path.join(os.homedir(), "Library", "Caches", "code-compass");
  return path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "code-compass");
}

const sleep = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** An exclusive lock on a snapshot slot: a file holding the owner's PID, taken over when that process is gone. */
function lockSlot(file: string): () => void {
  const timeout = Number(process.env.CODE_COMPASS_LOCK_TIMEOUT_MS ?? 30_000);
  const deadline = Date.now() + timeout;
  for (;;) {
    try {
      const fd = fs.openSync(file, "wx");
      fs.writeSync(fd, String(process.pid));
      fs.closeSync(fd);
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const pid = Number(fs.readFileSync(file, "utf8"));
      if (!Number.isInteger(pid) || pid <= 0 || !alive(pid)) {
        fs.rmSync(file, { force: true });
        continue;
      }
      if (Date.now() >= deadline) throw new UsageError("Another code-compass run is using this repository's snapshot.", "Retry when it finishes.");
      sleep(50);
    }
  }
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    process.off("exit", release);
    fs.rmSync(file, { force: true });
  };
  process.on("exit", release);
  return release;
}

/** Worktrees earlier versions kept inside the git directory: removed once. */
function removeLegacySnapshots(repo: string): void {
  const legacy = path.join(gitCommonDir(repo), "code-compass", "snapshots");
  if (!fs.existsSync(legacy)) return;
  for (const slot of fs.readdirSync(legacy)) {
    try {
      runGit(repo, ["worktree", "remove", "--force", path.join(legacy, slot)]);
    } catch {
      // not a registered worktree any more
    }
  }
  try {
    runGit(repo, ["worktree", "prune"]);
  } catch {
    // best effort
  }
  fs.rmSync(path.join(gitCommonDir(repo), "code-compass"), { recursive: true, force: true });
}

/**
 * The files of a commit, checked out into a reusable detached worktree in the per-user cache (outside the
 * repository, so tools that look for config in parent directories never see the working tree). The user's
 * working tree and `git status` are never touched. `slot` names the worktree (e.g. "base").
 * Git hooks and LFS filters (even a configured but uninstalled one) are disabled for the checkout.
 */
export function gitRefSnapshot(cwd: string, ref: string, slot: string): Snapshot {
  const root = repoRoot(cwd);
  const commit = resolveCommit(root, ref);
  const cache = cacheRoot();
  const key = crypto.createHash("sha256").update(fs.realpathSync(gitCommonDir(root))).digest("hex").slice(0, 16);
  const dir = path.join(cache, "snapshots", key, slot);
  const noHooks = path.join(cache, "no-hooks");
  fs.mkdirSync(noHooks, { recursive: true });
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  const release = lockSlot(`${dir}.lock`);
  try {
    removeLegacySnapshots(root);
    return checkoutSlot(root, dir, noHooks, commit, ref, release);
  } catch (err) {
    release();
    throw err;
  }
}

function checkoutSlot(root: string, dir: string, noHooks: string, commit: string, ref: string, release: () => void): Snapshot {
  const git = ["-c", `core.hooksPath=${noHooks}`, "-c", "filter.lfs.smudge=", "-c", "filter.lfs.process=", "-c", "filter.lfs.required=false"];
  const opts = { env: { GIT_LFS_SKIP_SMUDGE: "1" } };
  const create = () => {
    fs.rmSync(dir, { recursive: true, force: true });
    runGit(root, ["worktree", "prune"]);
    runGit(root, [...git, "worktree", "add", "-q", "--detach", "--force", dir, commit], opts);
  };
  if (fs.existsSync(path.join(dir, ".git"))) {
    try {
      runGit(dir, [...git, "checkout", "-q", "--detach", "--force", commit], opts);
    } catch {
      create(); // the slot's worktree vanished with a deleted or re-cloned repository
    }
  } else create();
  return { ...makeSnapshot(ref, fs.realpathSync(dir), commit, lsFiles(dir, [])), dispose: release };
}
