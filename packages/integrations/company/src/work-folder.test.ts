import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { NO_CHANGES } from "./turn-state.ts";
import { gitWorkFolder } from "./work-folder.ts";

const hasGit = (() => {
  try {
    execFileSync("git", ["--version"], { stdio: "ignore", windowsHide: true });
    return true;
  } catch {
    return false;
  }
})();

test(
  "a folder's commits over the time and its changes are read, on every branch",
  { skip: !hasGit },
  async () => {
    const folder = await mkdtemp(join(tmpdir(), "openceo-folder-"));
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args],
        { cwd: folder, stdio: "ignore", windowsHide: true },
      );
    try {
      git("init", "-q");
      await writeFile(join(folder, "a.txt"), "a");
      git("add", ".");
      git("commit", "-q", "-m", "最初のコミット");
      git("switch", "-q", "-c", "claude/other");
      await writeFile(join(folder, "b.txt"), "b");
      git("add", ".");
      git("commit", "-q", "-m", "枝のコミット");
      git("switch", "-q", "-");
      await writeFile(join(folder, "c.txt"), "c");

      const now = Date.now();
      const changes = await gitWorkFolder.changes(
        folder,
        new Date(now - 60_000).toISOString(),
        new Date(now + 60_000).toISOString(),
      );
      assert.equal(changes.commits.length, 2);
      assert.ok(changes.commits.some((one) => one.endsWith(" 枝のコミット")));
      assert.deepEqual(changes.files, ["?? c.txt"]);

      const before = await gitWorkFolder.changes(
        folder,
        new Date(now - 120_000).toISOString(),
        new Date(now - 60_000).toISOString(),
      );
      assert.deepEqual(before.commits, []);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  },
);

test("a folder that is not a repository is nothing seen, not a failure", async () => {
  const folder = await mkdtemp(join(tmpdir(), "openceo-folder-"));
  try {
    assert.deepEqual(
      await gitWorkFolder.changes(
        join(folder, "ない"),
        "2026-11-08T00:00:00.000Z",
        "2026-11-08T01:00:00.000Z",
      ),
      NO_CHANGES,
    );
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
