import { createRequire } from "node:module";
import { parseArgs } from "node:util";
import { runCheck, runDiff, UsageError, type CheckReport, type DiffReport } from "@code-compass/core";
import { jsPlugin } from "@code-compass/lang-js";
import { renderDiffMarkdown } from "./markdown.js";
import { renderCheckMarkdown, renderCheckTerminal, renderDiffTerminal } from "./terminal.js";

export interface Io {
  cwd: string;
  env: Record<string, string | undefined>;
  isTTY: boolean;
  stdout(text: string): void;
  stderr(text: string): void;
}

const VERSION: string = createRequire(import.meta.url)("../package.json").version;
const PLUGINS = [jsPlugin];
const FORMATS = ["terminal", "json", "md"] as const;
type Format = (typeof FORMATS)[number];

/** --fail-on values and the findings each one matches. */
const DIFF_FAIL: Record<string, (r: DiffReport) => boolean> = {
  reversal: (r) => r.reversals.length > 0,
  "new-cycle": (r) => r.cycles.some((c) => c.kind === "new"),
  cycle: (r) => r.cycles.length > 0,
  "new-package": (r) => r.externals.added.some((x) => !x.testOnly),
  unresolved: (r) => r.unresolved.length > 0,
  any: (r) => r.structural,
};
const CHECK_FAIL: Record<string, (r: CheckReport) => boolean> = {
  cycle: (r) => r.cycles.length > 0,
  unresolved: (r) => r.unresolved.length > 0,
  "parse-error": (r) => r.parseErrors.length > 0,
};

export const HELP = `code-compass ${VERSION}: see how a change affects your codebase's structure

Usage:
  code-compass diff  [--base <ref>] [--head <ref>|WORKTREE] [options]
      Compare the merge-base of --base (default: the default branch) with --head
      (default: the working tree, uncommitted changes included).
  code-compass check [--ref <ref>] [options]
      Cycles, unresolved imports and parse errors in one snapshot.

Options:
  --format terminal|json|md   Output format (default: terminal)
  --fail-on <list>            Exit 1 when a finding matches. diff: ${Object.keys(DIFF_FAIL).join(", ")}
                              check: ${Object.keys(CHECK_FAIL).join(", ")}
  --depth <n>                 Path segments that make an area for layering (default: 2)
  --blob-url <url>            Link markdown evidence, e.g. https://github.com/owner/repo/blob
  -h, --help                  Show this help
  -v, --version               Show the version

Exit codes: 0 no failing findings · 1 failing findings · 2 usage or git error · 3 internal error
`;

class ArgError extends Error {}

function failOn<T>(value: string | undefined, table: Record<string, (r: T) => boolean>): Array<(r: T) => boolean> {
  if (!value) return [];
  return value.split(",").map((v) => {
    const check = table[v.trim()];
    if (!check) throw new ArgError(`Unknown --fail-on value "${v}". Use one of: ${Object.keys(table).join(", ")}.`);
    return check;
  });
}

/** Run the CLI and return its exit code. All output goes through `io`, so tests can drive it. */
export function run(argv: string[], io: Io): number {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        base: { type: "string" }, head: { type: "string" }, ref: { type: "string" },
        format: { type: "string", default: "terminal" }, "fail-on": { type: "string" },
        depth: { type: "string" }, "blob-url": { type: "string" },
        help: { type: "boolean", short: "h" }, version: { type: "boolean", short: "v" },
      },
    });
    if (values.version) return io.stdout(`${VERSION}\n`), 0;
    const [command, ...rest] = positionals;
    if (values.help || !command) return io.stdout(HELP), 0;
    if (rest.length) throw new ArgError(`Unexpected argument "${rest[0]}".`);
    const format = values.format as Format;
    if (!FORMATS.includes(format)) throw new ArgError(`Unknown --format "${values.format}". Use terminal, json or md.`);
    const depth = values.depth === undefined ? undefined : Number(values.depth);
    if (depth !== undefined && !(Number.isInteger(depth) && depth >= 1)) throw new ArgError(`--depth must be a whole number ≥ 1, got "${values.depth}".`);
    const color = (io.isTTY && !io.env.NO_COLOR) || !!io.env.FORCE_COLOR;

    if (command === "diff") {
      const fails = failOn(values["fail-on"], DIFF_FAIL);
      const report = runDiff({ cwd: io.cwd, base: values.base, head: values.head, depth, plugins: PLUGINS });
      const blobUrl = values["blob-url"] ?? (io.env.GITHUB_REPOSITORY ? `${io.env.GITHUB_SERVER_URL ?? "https://github.com"}/${io.env.GITHUB_REPOSITORY}/blob` : undefined);
      io.stdout(
        format === "json" ? JSON.stringify({ schemaVersion: 1, command: "diff", ...report }, null, 2) + "\n"
        : format === "md" ? renderDiffMarkdown(report, { blobUrl })
        : renderDiffTerminal(report, { color }),
      );
      return fails.some((f) => f(report)) ? 1 : 0;
    }
    if (command === "check") {
      const fails = failOn(values["fail-on"], CHECK_FAIL);
      const report = runCheck({ cwd: io.cwd, ref: values.ref, plugins: PLUGINS });
      io.stdout(
        format === "json" ? JSON.stringify({ schemaVersion: 1, command: "check", ...report }, null, 2) + "\n"
        : format === "md" ? renderCheckMarkdown(report)
        : renderCheckTerminal(report, { color }),
      );
      return fails.some((f) => f(report)) ? 1 : 0;
    }
    throw new ArgError(`Unknown command "${command}". Use diff or check.`);
  } catch (err) {
    if (err instanceof UsageError) {
      io.stderr(`code-compass: ${err.message}\n${err.hint ? `hint: ${err.hint}\n` : ""}`);
      return 2;
    }
    if (err instanceof ArgError || (err as { code?: string }).code?.startsWith("ERR_PARSE_ARGS")) {
      io.stderr(`code-compass: ${(err as Error).message}\nRun code-compass --help for usage.\n`);
      return 2;
    }
    io.stderr(`code-compass: internal error: ${(err as Error).stack ?? err}\nPlease report this at https://github.com/anubhav-kayal/code-compass/issues\n`);
    return 3;
  }
}
