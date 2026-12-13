import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { acquireLock } from "../src/lock.js";

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "cc-lock-")));
const timeout = (ms: number) => ({ timeoutMs: ms, onTimeout: () => new Error("timed out") });

describe("acquireLock", () => {
  it("excludes a second holder until released, and releases only its own lock", () => {
    const file = path.join(tmp(), "slot.lock");
    const release = acquireLock(file, timeout(150));
    expect(() => acquireLock(file, timeout(150))).toThrow("timed out");
    release();
    expect(fs.existsSync(file)).toBe(false);
    const again = acquireLock(file, timeout(150));
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, host: os.hostname(), started: Date.now(), token: "someone-else" }));
    again();
    expect(fs.existsSync(file)).toBe(true);
  });

  it("takes over a lock whose process is gone or that is too old, but never one being written", () => {
    const file = path.join(tmp(), "slot.lock");
    const stale = (extra: object) => fs.writeFileSync(file, JSON.stringify({ host: os.hostname(), started: Date.now(), token: "t", ...extra }));
    stale({ pid: 999999 });
    acquireLock(file, timeout(150))();
    stale({ pid: process.pid, host: "elsewhere", started: Date.now() - 10_000 });
    acquireLock(file, { ...timeout(150), maxAgeMs: 1000 })();
    fs.writeFileSync(file, "");
    expect(() => acquireLock(file, timeout(150))).toThrow("timed out");
  });

  it("lets six processes take turns without a crash or two holders at once", async () => {
    const dir = tmp();
    const lock = path.join(dir, "slot.lock");
    const counter = path.join(dir, "counter");
    const log = path.join(dir, "log");
    fs.writeFileSync(counter, "0");
    fs.writeFileSync(log, "");
    const child = path.join(dir, "child.mjs");
    fs.writeFileSync(child, `
      import fs from "node:fs";
      const { acquireLock } = await import(process.argv[2]);
      const [lock, counter, log, n] = process.argv.slice(3);
      const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      for (let i = 0; i < Number(n); i++) {
        const release = acquireLock(lock, { timeoutMs: 120000 });
        if (fs.readFileSync(counter, "utf8") !== "0") { console.error("two holders"); process.exit(2); }
        fs.writeFileSync(counter, "1");
        nap(2);
        fs.writeFileSync(counter, "0");
        fs.appendFileSync(log, "x");
        release();
      }
    `);
    const mod = new URL("../src/lock.ts", import.meta.url).href;
    const runs = Array.from({ length: 6 }, () =>
      new Promise<{ code: number | null; stderr: string }>((resolve) => {
        const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", child, mod, lock, counter, log, "15"], { stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        p.stderr.on("data", (d) => (stderr += d));
        p.on("close", (code) => resolve({ code, stderr }));
      }),
    );
    const results = await Promise.all(runs);
    expect(results.map((r) => r.stderr.trim()).filter(Boolean)).toEqual([]);
    expect(results.map((r) => r.code)).toEqual([0, 0, 0, 0, 0, 0]);
    expect(fs.readFileSync(log, "utf8")).toHaveLength(90);
    expect(fs.existsSync(lock)).toBe(false);
  });
});
