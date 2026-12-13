import { describe, expect, it } from "vitest";
import { run } from "../src/main.js";
import { commit, git, makeRepo, writeFiles } from "../../core/test/helpers.js";

function cli(cwd: string, ...argv: string[]) {
  let stdout = "";
  let stderr = "";
  const code = run(argv, { cwd, env: {}, isTTY: false, stdout: (s) => (stdout += s), stderr: (s) => (stderr += s) });
  return { code, stdout, stderr };
}

/** A repo whose working tree adds a reversal: src/errors → src/utils while src/utils → src/errors exists. */
function reversalRepo() {
  const { dir } = makeRepo({
    "src/utils/body.ts": `import { E } from "../errors/E.js";\nexport const body = E;\n`,
    "src/errors/E.ts": `export class E {}\n`,
    "src/utils/is.ts": `export const isError = (x: unknown) => x instanceof Error;\n`,
  });
  writeFiles(dir, { "src/errors/F.ts": `import { isError } from "../utils/is.js";\nexport const f = isError;\n` });
  return dir;
}

describe("code-compass diff", () => {
  it("prints the report and exits 0 when no --fail-on matches", () => {
    const r = cli(reversalRepo(), "diff", "--base", "main");
    expect(r.code).toBe(0);
    expect(r.stdout).toContain("Layering reversal  src/errors → src/utils");
    expect(r.stdout).toContain("src/errors/F.ts:1 → src/utils/is.ts");
  });

  it("exits 1 when a finding matches --fail-on", () => {
    expect(cli(reversalRepo(), "diff", "--base", "main", "--fail-on", "new-cycle,reversal").code).toBe(1);
    expect(cli(reversalRepo(), "diff", "--base", "main", "--fail-on", "new-cycle").code).toBe(0);
  });

  it("writes versioned JSON and Markdown", () => {
    const dir = reversalRepo();
    const json = JSON.parse(cli(dir, "diff", "--base", "main", "--format", "json").stdout);
    expect(json).toMatchObject({ schemaVersion: 1, command: "diff", head: { ref: "WORKTREE" } });
    expect(json.reversals).toHaveLength(1);
    expect(cli(dir, "diff", "--base", "main", "--format", "md").stdout).toMatch(/^### 🧭 Code Compass: 1 layering reversal/);
  });

  it("links Markdown evidence to the repository when run in GitHub Actions", () => {
    const dir = reversalRepo();
    git(dir, "checkout", "-q", "-b", "feat");
    const sha = commit(dir, {});
    let out = "";
    run(["diff", "--base", "main", "--head", "feat", "--format", "md"], {
      cwd: dir, isTTY: false, stdout: (s) => (out += s), stderr: () => {},
      env: { GITHUB_SERVER_URL: "https://github.com", GITHUB_REPOSITORY: "o/r" },
    });
    expect(out).toContain(`(https://github.com/o/r/blob/${sha}/src/errors/F.ts#L1)`);
  });

  it("does not fail --fail-on new-package for packages used only by tests", () => {
    const { dir } = makeRepo({ "src/a.ts": "export {};\n" });
    writeFiles(dir, { "test/a.test.ts": `import "vitest";\n` });
    expect(cli(dir, "diff", "--base", "main", "--fail-on", "new-package").code).toBe(0);
    writeFiles(dir, { "src/b.ts": `import "zod";\n` });
    expect(cli(dir, "diff", "--base", "main", "--fail-on", "new-package").code).toBe(1);
  });

  it("exits 2 with a hint for an unknown ref", () => {
    const { dir } = makeRepo({ "a.ts": "" });
    const r = cli(dir, "diff", "--base", "nope");
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Unknown git ref "nope"');
    expect(r.stderr).toContain("hint:");
  });
});

describe("code-compass check", () => {
  it("reports cycles and fails on them when asked", () => {
    const { dir } = makeRepo({ "a.ts": `import "./b.js";\n`, "b.ts": `import "./a.js";\n` });
    const r = cli(dir, "check", "--fail-on", "cycle");
    expect(r.code).toBe(1);
    expect(r.stdout).toContain("2 modules: a.ts, b.ts");
  });
});

describe("arguments", () => {
  it("prints help and the version", () => {
    expect(cli(".", "--help").stdout).toContain("code-compass diff");
    expect(cli(".", "--version").stdout).toMatch(/^\d+\.\d+\.\d+/);
  });

  it("exits 2 for unknown commands, options and --fail-on values", () => {
    expect(cli(".", "frobnicate").code).toBe(2);
    expect(cli(".", "diff", "--colour").code).toBe(2);
    const bad = cli(".", "diff", "--fail-on", "everything");
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("reversal, new-cycle, cycle, new-package, unresolved, any");
    expect(cli(".", "diff", "--depth", "zero").code).toBe(2);
  });
});
