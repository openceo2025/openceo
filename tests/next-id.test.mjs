import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  formatId,
  handedOut,
  nextId,
  numbersIn,
} from "../scripts/lib/next-id.mjs";

function git(cwd, ...args) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(folder, tasks, adrs) {
  mkdirSync(path.join(folder, "tasks"), { recursive: true });
  mkdirSync(path.join(folder, "docs", "decisions"), { recursive: true });
  writeFileSync(
    path.join(folder, "tasks", "backlog.json"),
    JSON.stringify({ tasks: tasks.map((id) => ({ id })) }, null, 2),
  );
  for (const adr of adrs)
    writeFileSync(path.join(folder, "docs", "decisions", `${adr}-x.md`), "x");
}

test("numbers come from task ids and ADR file names", () => {
  const found = numbersIn(
    JSON.stringify({
      tasks: [{ id: "CO-009" }, { id: "CO-012" }, { id: "OFF-3" }],
    }),
    ["0007-a.md", "0011-b.md", "README.md"],
  );
  assert.equal(found.get("CO"), 12);
  assert.equal(found.get("OFF"), 3);
  assert.equal(found.get("ADR"), 11);
  assert.equal(formatId("CO", 13), "CO-013");
  assert.equal(formatId("ADR", 12), "0012");
});

test("the next number passes every worktree, branch and number handed out", () => {
  const root = mkdtempSync(path.join(tmpdir(), "openceo-ids-"));
  const main = path.join(root, "repo");
  mkdirSync(main);
  try {
    git(main, "init", "-q", "-b", "main");
    git(main, "config", "user.email", "test@example.com");
    git(main, "config", "user.name", "test");
    write(main, ["CO-005"], ["0003"]);
    git(main, "add", "-A");
    git(main, "commit", "-q", "-m", "base");
    // A branch with no worktree of its own took higher numbers.
    git(main, "checkout", "-q", "-b", "other");
    write(main, ["CO-005", "CO-007"], ["0003", "0009"]);
    git(main, "add", "-A");
    git(main, "commit", "-q", "-m", "other");
    git(main, "checkout", "-q", "main");
    // A worktree holds an uncommitted higher one.
    const side = path.join(root, "side");
    git(main, "worktree", "add", "-q", "-b", "side", side);
    write(side, ["CO-005", "CO-008"], ["0003"]);

    assert.equal(nextId(side, "CO", "a"), "CO-009");
    assert.equal(nextId(main, "CO", "b"), "CO-010", "the first is kept");
    assert.equal(nextId(main, "ADR", "a"), "0010");
    const ledger = handedOut(side);
    assert.deepEqual(
      ledger.CO.map((one) => [one.id, one.by]),
      [
        ["CO-009", "a"],
        ["CO-010", "b"],
      ],
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
