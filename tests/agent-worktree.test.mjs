import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  clearModules,
  hasChanges,
  planWorktree,
  unlinkModules,
} from "../scripts/lib/agent-worktree.mjs";

test("each agent and task gets a folder beside the repository and a branch (ADR 0096)", () => {
  const repoRoot = path.join(tmpdir(), "sato", "OpenCEO");
  assert.deepEqual(
    planWorktree({ repoRoot, agent: "codex", task: "child-room" }),
    {
      branch: "codex/child-room",
      folder: path.join(
        tmpdir(),
        "sato",
        "OpenCEO-worktrees",
        "codex-child-room",
      ),
    },
  );
  for (const [agent, task] of [
    ["Codex", "a"],
    ["codex", "../up"],
    ["codex", "has space"],
    ["", "a"],
    ["claude", ""],
  ]) {
    assert.ok(
      "problem" in planWorktree({ repoRoot, agent, task }),
      `${agent} ${task}`,
    );
  }
});

test("a linked node_modules is taken out before a worktree goes, and what it points to stays", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "openceo-worktree-"));
  try {
    const main = path.join(dir, "main", "node_modules");
    mkdirSync(main, { recursive: true });
    writeFileSync(path.join(main, "kept.txt"), "kept");
    const tree = path.join(dir, "tree");
    mkdirSync(tree);
    symlinkSync(main, path.join(tree, "node_modules"), "junction");
    assert.equal(unlinkModules(tree), true);
    assert.equal(existsSync(path.join(tree, "node_modules")), false);
    assert.equal(
      existsSync(path.join(main, "kept.txt")),
      true,
      "the main one is untouched",
    );
    // A real folder of its own is not a link and is left for git to remove.
    const own = path.join(dir, "own");
    mkdirSync(path.join(own, "node_modules"), { recursive: true });
    assert.equal(unlinkModules(own), false);
    assert.equal(unlinkModules(path.join(dir, "missing")), false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("uncommitted changes keep a worktree from being removed", () => {
  assert.equal(hasChanges(""), false);
  assert.equal(hasChanges("\n"), false);
  assert.equal(hasChanges(" M src/a.ts\n"), true);
  assert.equal(hasChanges("?? new.txt"), true);
});

test("a worktree's own packages are cleared before git removes it; a link is only taken out", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "openceo-worktree-"));
  try {
    const own = path.join(dir, "own", "node_modules", "deep", "deeper");
    mkdirSync(own, { recursive: true });
    writeFileSync(path.join(own, "x.js"), "x");
    assert.equal(clearModules(path.join(dir, "own")), "removed");
    assert.equal(existsSync(path.join(dir, "own", "node_modules")), false);
    const main = path.join(dir, "main", "node_modules");
    mkdirSync(main, { recursive: true });
    writeFileSync(path.join(main, "kept.txt"), "kept");
    const tree = path.join(dir, "tree");
    mkdirSync(tree);
    symlinkSync(main, path.join(tree, "node_modules"), "junction");
    assert.equal(clearModules(tree), "unlinked");
    assert.equal(existsSync(path.join(main, "kept.txt")), true);
    assert.equal(clearModules(path.join(dir, "none")), "none");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
