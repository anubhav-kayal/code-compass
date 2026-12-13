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

function readInfo(file: string): LockInfo | "missing" | "unreadable" {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    if (code(err) === "ENOENT") return "missing";
    throw err;
  }
  try {
    const info = JSON.parse(text);
    return typeof info?.pid === "number" && typeof info.token === "string" ? info : "unreadable";
  } catch {
    return "unreadable";
  }
}

/**
 * An exclusive lock file. The content is published atomically (written to a temp file, then hard-linked into
 * place), so a contender never sees a half-written lock. A lock is stale when its process is gone (same host)
 * or it is older than `maxAgeMs`; one contender wins the takeover through an atomic rename.
 * Returns the release function, which removes the lock only while it still carries this holder's token.
 */
export function acquireLock(file: string, opts: LockOptions = {}): () => void {
  const timeoutMs = opts.timeoutMs ?? 10 * 60_000;
  const maxAgeMs = opts.maxAgeMs ?? 6 * 3_600_000;
  const deadline = Date.now() + timeoutMs;
  const token = crypto.randomBytes(8).toString("hex");
  const tmp = `${file}.${process.pid}.${token}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify({ pid: process.pid, host: os.hostname(), started: Date.now(), token } satisfies LockInfo));
  try {
    for (;;) {
      try {
        fs.linkSync(tmp, file);
        break;
      } catch (err) {
        if (code(err) !== "EEXIST") throw err;
      }
      const info = readInfo(file);
      if (info === "missing") continue;
      if (info !== "unreadable") {
        const stale = (info.host === os.hostname() && !alive(info.pid)) || Date.now() - info.started > maxAgeMs;
        if (stale) {
          const aside = `${file}.stale.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
          try {
            fs.renameSync(file, aside);
          } catch (err) {
            if (code(err) === "ENOENT") continue;
            throw err;
          }
          const taken = readInfo(aside);
          if (taken !== "missing" && taken !== "unreadable" && taken.token !== info.token) {
            try {
              fs.linkSync(aside, file); // a live lock was replaced in between: put it back
            } catch {
              // someone else already holds the lock
            }
          }
          fs.rmSync(aside, { force: true });
          continue;
        }
      }
      if (Date.now() >= deadline) throw opts.onTimeout?.() ?? new Error(`Timed out waiting for lock ${file}`);
      sleep(25);
    }
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    process.off("exit", release);
    const info = readInfo(file);
    if (info !== "missing" && info !== "unreadable" && info.token === token) fs.rmSync(file, { force: true });
  };
  process.on("exit", release);
  return release;
}
