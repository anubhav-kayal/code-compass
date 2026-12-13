import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// Snapshot worktrees go to a per-user cache; tests must never write to the real one.
process.env.CODE_COMPASS_CACHE ??= fs.mkdtempSync(path.join(os.tmpdir(), "cc-test-cache-"));
