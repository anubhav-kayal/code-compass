import { execFileSync } from "node:child_process";
import path from "node:path";

/** A failure the user can fix (unknown ref, shallow clone, not a repository). The CLI maps it to exit code 2. */
export class UsageError extends Error {
  constructor(message: string, readonly hint?: string) {
    super(message);
    this.name = "UsageError";
  }
}

/** Run git without a terminal prompt (never ask for credentials) and return stdout. */
export function runGit(cwd: string, args: string[]): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      maxBuffer: 1 << 30,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    });
  } catch (err) {
    const e = err as { stderr?: string; message: string };
    throw new Error(`git ${args.join(" ")} failed: ${(e.stderr || e.message).trim()}`);
  }
}

export function repoRoot(cwd: string): string {
  try {
    return runGit(cwd, ["rev-parse", "--show-toplevel"]).trim();
  } catch {
    throw new UsageError(`${cwd} is not inside a git repository.`, "Run Code Compass from a git checkout.");
  }
}

/** The full commit SHA for a ref, or a UsageError naming the ref. */
export function resolveCommit(repo: string, ref: string): string {
  try {
    return runGit(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).trim();
  } catch {
    throw new UsageError(`Unknown git ref "${ref}".`, "Check the branch or commit name, and fetch it if it only exists on the remote.");
  }
}

/** The shared .git directory (the same for every worktree of the repository). */
export function gitCommonDir(repo: string): string {
  return path.resolve(repo, runGit(repo, ["rev-parse", "--git-common-dir"]).trim());
}
