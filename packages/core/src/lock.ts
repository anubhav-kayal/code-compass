import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";

export interface LockOptions {
  /** How long to wait for a held lock (default 10 minutes). */
  timeoutMs?: number;
  /** A lock older than this is stale whatever its owner does (default 6 hours). */
  maxAgeMs?: number;
  /** The error to throw when the wait times out. */
  onTimeout?: () => Error;
  /** Hard-link primitive; replaceable for tests. Without hard links the lock is created with `wx`. */
  link?: (src: string, dst: string) => void;
}

interface LockInfo {
  pid: number;
  host: string;
  started: number;
  token: string;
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

const code = (err: unknown) => (err as NodeJS.ErrnoException).code;

const UNPARSABLE_STALE_MS = 5_000;
const GUARD_STALE_MS = 10_000;
const NO_LINKS = new Set(["ENOTSUP", "EPERM", "EXDEV", "ENOSYS", "EOPNOTSUPP"]);

type Read = LockInfo | "missing" | "unreadable" | "broken";

/** "unreadable" content may still be being written; once its mtime is older than 5 s it is "broken" (stale). */
function readInfo(file: string): Read {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (code(err) === "ENOENT") return "missing";
    throw err;
  }
  try {
    const info = JSON.parse(text);
    if (typeof info?.pid === "number" && typeof info.token === "string") return info;
  } catch {
    // fall through
  }
  try {
    return Date.now() - fs.statSync(file).mtimeMs > UNPARSABLE_STALE_MS ? "broken" : "unreadable";
  } catch {
    return "missing";
  }
}

const isStale = (info: LockInfo, maxAgeMs: number) =>
  (info.host === os.hostname() && !alive(info.pid)) || Date.now() - info.started > maxAgeMs;

function publisher(link: (src: string, dst: string) => void) {
  let linking = true;
  /** Creates `dest` exclusively with `content`; false when it already exists. */
  return (dest: string, content: string): boolean => {
    if (linking) {
      const tmp = `${dest}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
      try {
        fs.writeFileSync(tmp, content);
        link(tmp, dest);
        return true;
      } catch (err) {
        if (code(err) === "EEXIST") return false;
        if (!NO_LINKS.has(code(err) ?? "")) throw err;
        linking = false;
      } finally {
        fs.rmSync(tmp, { force: true });
      }
    }
    let fd: number;
    try {
      fd = fs.openSync(dest, "wx");
    } catch (err) {
      if (code(err) === "EEXIST") return false;
      throw err;
    }
    try {
      fs.writeSync(fd, content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    return true;
  };
}

const newInfo = (): LockInfo => ({ pid: process.pid, host: os.hostname(), started: Date.now(), token: crypto.randomBytes(8).toString("hex") });

const removeIfToken = (file: string, token: string) => {
  const info = readInfo(file);
  if (info !== "missing" && info !== "unreadable" && info !== "broken" && info.token === token) fs.rmSync(file, { force: true });
};

/**
 * Removes the lock at `file` if it is still the one judged stale (`token`; null for an unparsable lock),
 * serialised by the exclusive guard `${file}.break` so that two breakers can never remove a fresh lock.
 * Returns false when another breaker holds the guard.
 */
export function breakLock(file: string, token: string | null, link: LockOptions["link"] = fs.linkSync): boolean {
  const guard = `${file}.break`;
  const mine = newInfo();
  if (!publisher(link)(guard, JSON.stringify(mine))) {
    const g = readInfo(guard);
    if (g === "missing") return true;
    let stale = g === "broken";
    if (g !== "unreadable" && g !== "broken") {
      let age = 0;
      try {
        age = Date.now() - fs.statSync(guard).mtimeMs;
      } catch {
        return true;
      }
      stale = (g.host === os.hostname() && !alive(g.pid)) || age > GUARD_STALE_MS;
    }
    if (stale) fs.rmSync(guard, { force: true });
    return stale;
  }
  try {
    const cur = readInfo(file);
    if (token === null ? cur === "broken" : cur !== "missing" && cur !== "unreadable" && cur !== "broken" && cur.token === token) fs.unlinkSync(file);
  } catch (err) {
    if (code(err) !== "ENOENT") throw err;
  } finally {
    removeIfToken(guard, mine.token);
  }
  return true;
}

const held = new Set<() => void>();
const onSignal = (sig: NodeJS.Signals) => {
  for (const release of [...held]) release();
  process.kill(process.pid, sig);
};
const onSigint = () => onSignal("SIGINT");
const onSigterm = () => onSignal("SIGTERM");
const track = (release: () => void) => {
  if (held.size === 0) {
    process.on("SIGINT", onSigint);
    process.on("SIGTERM", onSigterm);
  }
  held.add(release);
};
const untrack = (release: () => void) => {
  held.delete(release);
  if (held.size === 0) {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
  }
};

/**
 * An exclusive lock file. The content is published atomically (hard-linked into place; on filesystems without
 * hard links created with `wx`, where a half-written file reads as "being written" until 5 s old). A lock is
 * stale when its process is gone (same host) or it is older than `maxAgeMs`; stale locks are removed under the
 * `.break` guard (see `breakLock`). Held locks are released on exit, SIGINT and SIGTERM.
 * Returns the release function, which removes the lock only while it still carries this holder's token.
 */
export function acquireLock(file: string, opts: LockOptions = {}): () => void {
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  const maxAgeMs = opts.maxAgeMs ?? 6 * 3_600_000;
  const link = opts.link ?? fs.linkSync;
  const deadline = Date.now() + timeoutMs;
  const mine = newInfo();
  const content = JSON.stringify(mine);
  const publish = publisher(link);
  for (;;) {
    if (publish(file, content)) break;
    const info = readInfo(file);
    if (info === "missing") continue;
    if (info !== "unreadable") {
      const stale = info === "broken" || isStale(info, maxAgeMs);
      if (stale && breakLock(file, info === "broken" ? null : info.token, link)) continue;
    }
    if (Date.now() >= deadline) throw opts.onTimeout?.() ?? new Error(`Timed out waiting for lock ${file}`);
    sleep(25);
  }
  let open = true;
  const release = () => {
    if (!open) return;
    open = false;
    process.off("exit", release);
    untrack(release);
    removeIfToken(file, mine.token);
  };
  process.on("exit", release);
  track(release);
  return release;
}
