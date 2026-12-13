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
export function runGit(cwd: string, args: string[], opts: { env?: Record<string, string> } = {}): string {
  try {
    return execFileSync("git", ["-C", cwd, ...args], {
      encoding: "utf8",
      maxBuffer: 1 << 30,
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...opts.env, GIT_TERMINAL_PROMPT: "0" },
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

export function isShallow(repo: string): boolean {
  return runGit(repo, ["rev-parse", "--is-shallow-repository"]).trim() === "true";
}

/** The best common ancestor of two refs. Fails clearly on shallow clones, where it is usually missing. */
export function mergeBase(repo: string, a: string, b: string): string {
  try {
    return runGit(repo, ["merge-base", a, b]).trim();
  } catch {
    throw new UsageError(
      `No merge-base between "${a}" and "${b}".`,
      isShallow(repo) ? "This is a shallow clone. In GitHub Actions use actions/checkout with fetch-depth: 0." : "The refs share no history.",
    );
  }
}

/** Files changed between a commit and another commit, or the working tree (untracked files included) when `head` is null. */
export function changedFiles(repo: string, base: string, head: string | null): string[] {
  const split = (out: string) => out.split("\0").filter(Boolean);
  const out = split(runGit(repo, ["diff", "--name-only", "-z", "--no-renames", base, ...(head ? [head] : [])]));
  if (!head) out.push(...split(runGit(repo, ["ls-files", "-z", "--others", "--exclude-standard"])));
  return [...new Set(out)].sort();
}

/**
 * Renames (base path → head path) between a commit and another commit, or the working tree when `head` is null.
 * Against the working tree only staged renames are detected: git sees an untracked new file as an addition.
 */
export function renamedFiles(repo: string, base: string, head: string | null): Map<string, string> {
  const tokens = runGit(repo, ["diff", "-M", "--name-status", "-z", base, ...(head ? [head] : [])]).split("\0");
  const out = new Map<string, string>();
  for (let i = 0; i < tokens.length; i++) {
    const status = tokens[i]!;
    if (status.startsWith("R")) out.set(tokens[i + 1]!, tokens[i + 2]!), (i += 2);
    else if (status.startsWith("C")) i += 2;
    else if (status) i += 1;
  }
  return out;
}

const refExists = (repo: string, ref: string) => {
  try {
    runGit(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
};

/** The branch a change is compared against by default: origin's default branch, else main, else master. */
export function defaultBaseRef(repo: string): string {
  try {
    const remoteHead = runGit(repo, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"]).trim();
    if (remoteHead) return remoteHead.replace(/^refs\/remotes\//, "");
  } catch {
    // no remote default branch recorded
  }
  for (const ref of ["main", "master", "origin/main", "origin/master"]) if (refExists(repo, ref)) return ref;
  throw new UsageError("Could not find a default branch to compare against.", "Pass --base <ref>.");
}
