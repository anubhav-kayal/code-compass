import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { acquireLock, breakLock } from "../src/lock.js";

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

  it("a breaker acting on a stale token never removes a lock someone else took since", () => {
    const file = path.join(tmp(), "slot.lock");
    const dead = spawnSync(process.execPath, ["-e", ""]).pid!;
    fs.writeFileSync(file, JSON.stringify({ pid: dead, host: os.hostname(), started: Date.now(), token: "old" }));
    expect(breakLock(file, "old")).toBe(true);
    expect(fs.existsSync(file)).toBe(false);
    const fresh = acquireLock(file, timeout(150));
    expect(breakLock(file, "old")).toBe(true);
    expect(fs.existsSync(file)).toBe(true);
    expect(() => acquireLock(file, timeout(150))).toThrow("timed out");
    fresh();
    expect(fs.existsSync(`${file}.break`)).toBe(false);
  });

  it("removes a break guard left behind by a dead process", () => {
    const file = path.join(tmp(), "slot.lock");
    const dead = spawnSync(process.execPath, ["-e", ""]).pid!;
    const info = { pid: dead, host: os.hostname(), started: Date.now(), token: "t" };
    fs.writeFileSync(file, JSON.stringify(info));
    fs.writeFileSync(`${file}.break`, JSON.stringify({ ...info, token: "guard" }));
    acquireLock(file, timeout(2000))();
    expect(fs.existsSync(`${file}.break`)).toBe(false);
  });

  it("works without hard links, and takes over an unparsable lock only once it is 5 s old", () => {
    const file = path.join(tmp(), "slot.lock");
    const link = () => {
      throw Object.assign(new Error("not supported"), { code: "ENOTSUP" });
    };
    const release = acquireLock(file, { ...timeout(150), link });
    expect(() => acquireLock(file, { ...timeout(150), link })).toThrow("timed out");
    release();
    expect(fs.existsSync(file)).toBe(false);
    fs.writeFileSync(file, "{trunc");
    expect(() => acquireLock(file, timeout(150))).toThrow("timed out");
    const old = new Date(Date.now() - 6000);
    fs.utimesSync(file, old, old);
    acquireLock(file, { ...timeout(150), link })();
    expect(fs.existsSync(file)).toBe(false);
  });

  it("survives stale locks injected while twelve processes contend", async () => {
    const dir = tmp();
    const lock = path.join(dir, "slot.lock");
    const counter = path.join(dir, "counter");
    fs.writeFileSync(counter, "0");
    const dead = spawnSync(process.execPath, ["-e", ""]).pid!;
    const child = path.join(dir, "child.mjs");
    fs.writeFileSync(child, `
      import fs from "node:fs";
      import os from "node:os";
      const { acquireLock } = await import(process.argv[2]);
      const [lock, counter, n, dead] = process.argv.slice(3);
      const nap = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
      for (let i = 0; i < Number(n); i++) {
        if (Math.random() < 0.3) {
          const t = lock + "." + process.pid + ".inject";
          fs.writeFileSync(t, JSON.stringify({ pid: Number(dead), host: os.hostname(), started: Date.now(), token: "dead" + process.pid + i }));
          try { fs.linkSync(t, lock); } catch {}
          fs.rmSync(t, { force: true });
        }
        const release = acquireLock(lock, { timeoutMs: 20000 });
        if (fs.readFileSync(counter, "utf8") !== "0") { console.error("two holders"); process.exit(2); }
        fs.writeFileSync(counter, "1");
        nap(2);
        fs.writeFileSync(counter, "0");
        release();
      }
    `);
    const mod = new URL("../src/lock.ts", import.meta.url).href;
    const runs = Array.from({ length: 12 }, () =>
      new Promise<{ code: number | null; stderr: string }>((resolve) => {
        const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", child, mod, lock, counter, "10", String(dead)], { stdio: ["ignore", "ignore", "pipe"] });
        let stderr = "";
        p.stderr.on("data", (d) => (stderr += d));
        p.on("close", (code) => resolve({ code, stderr }));
      }),
    );
    const results = await Promise.all(runs);
    expect(results.map((r) => r.stderr.trim()).filter(Boolean)).toEqual([]);
    expect(results.map((r) => r.code)).toEqual(Array(12).fill(0));
  }, 30_000);

  it("never swallows SIGINT during synchronous work, and the abandoned lock is taken over", async () => {
    const dir = tmp();
    const lock = path.join(dir, "slot.lock");
    const child = path.join(dir, "child.mjs");
    fs.writeFileSync(child, `
      const { acquireLock } = await import(process.argv[2]);
      acquireLock(process.argv[3]);
      console.log("ready");
      const end = Date.now() + 3000;
      while (Date.now() < end);
    `);
    const mod = new URL("../src/lock.ts", import.meta.url).href;
    const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", child, mod, lock], { stdio: ["ignore", "pipe", "ignore"] });
    await new Promise((resolve) => p.stdout.once("data", resolve));
    const closed = new Promise<{ code: number | null; sig: string | null }>((resolve) => p.on("close", (code, sig) => resolve({ code, sig })));
    await new Promise((resolve) => setTimeout(resolve, 300));
    const t0 = Date.now();
    p.kill("SIGINT");
    const { code, sig } = await closed;
    expect(sig === "SIGINT" || code === 130).toBe(true);
    expect(Date.now() - t0).toBeLessThan(1000);
    acquireLock(lock, timeout(2000))();
  });

  it("removes only the stale break guard it judged, not a fresh one that replaced it", () => {
    const file = path.join(tmp(), "slot.lock");
    const dead = spawnSync(process.execPath, ["-e", ""]).pid!;
    const base = { host: os.hostname(), started: Date.now() };
    fs.writeFileSync(file, JSON.stringify({ ...base, pid: dead, token: "t" }));
    const guard = `${file}.break`;
    fs.writeFileSync(guard, JSON.stringify({ ...base, pid: dead, token: "A" }));
    const realRead = fs.readFileSync;
    let swapped = false;
    const spy = vi.spyOn(fs, "readFileSync").mockImplementation(((p: fs.PathOrFileDescriptor, o?: any) => {
      const text = realRead(p, o);
      if (!swapped && p === guard) {
        swapped = true;
        fs.writeFileSync(guard, JSON.stringify({ ...base, pid: process.pid, token: "B" }));
      }
      return text;
    }) as typeof fs.readFileSync);
    try {
      breakLock(file, "t");
    } finally {
      spy.mockRestore();
    }
    expect(JSON.parse(fs.readFileSync(guard, "utf8")).token).toBe("B");
  });
});
