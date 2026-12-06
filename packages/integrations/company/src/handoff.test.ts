import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import {
  checkpoint,
  gitWorktrees,
  handoffNotice,
  wipMessage,
  withOneResume,
  writtenPaths,
  type Handoff,
  type WorktreePort,
} from "./handoff.ts";

test("the paths a run wrote come from its edit tools and Codex's file changes", () => {
  assert.deepEqual(
    writtenPaths({
      sequence: 1,
      kind: "tool_started",
      tool: "Write",
      detail: JSON.stringify({ file_path: "C:\\wt\\a.md", content: "x" }),
    }),
    ["C:\\wt\\a.md"],
  );
  assert.deepEqual(
    writtenPaths({
      sequence: 2,
      kind: "file_change",
      changes: [{ path: "C:\\wt\\b.ts" }, { path: "relative.ts" }],
    }),
    ["C:\\wt\\b.ts"],
  );
  // Reading is not writing, and a relative path says nothing of where.
  assert.deepEqual(
    writtenPaths({
      sequence: 3,
      kind: "tool_started",
      tool: "Read",
      detail: { file_path: "C:\\wt\\c.md" },
    }),
    [],
  );
});

test("own worktrees are committed as wip; a shared checkout and a failed commit are only named", async () => {
  const made: string[] = [];
  const port: WorktreePort = {
    async find(path) {
      if (path.startsWith("C:\\shared"))
        return { root: "C:\\shared", linked: false, branch: "main" };
      if (path.startsWith("C:\\stuck"))
        return { root: "C:\\stuck", linked: true, branch: "x/stuck" };
      return { root: "C:\\wt", linked: true, branch: "nao/notes" };
    },
    async changed(root) {
      return root === "C:\\clean" ? 0 : 3;
    },
    async commitWip(root, message) {
      made.push(`${root}:${message.split("\n")[0]!}`);
      return root === "C:\\stuck" ? null : "abc1234";
    },
    async merged() {
      return null;
    },
  };
  const saved = await checkpoint(
    port,
    ["C:\\wt\\a.md", "C:\\wt\\b.md", "C:\\shared\\c.md", "C:\\stuck\\d.md"],
    wipMessage({
      name: "ナオ",
      why: "利用枠で止まりました",
      said: "記事",
      turnId: "t1",
    }),
  );
  assert.deepEqual(saved.commits, [
    { root: "C:\\wt", branch: "nao/notes", commit: "abc1234" },
  ]);
  assert.deepEqual(saved.left, [
    { root: "C:\\shared", changed: 3, why: "shared" },
    { root: "C:\\stuck", changed: 3, why: "failed" },
  ]);
  assert.equal(
    made.length,
    2,
    "one commit per worktree, none in the shared one",
  );
  assert.match(made[0]!, /wip\(ナオ\): 利用枠で止まりました/u);
});

test("with real git, only the linked worktree gets the wip commit", async () => {
  const root = await mkdtemp(join(tmpdir(), "openceo-handoff-"));
  const main = join(root, "repo");
  const own = join(root, "own");
  const git = (cwd: string, ...args: string[]) =>
    execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  try {
    execFileSync("git", ["init", "-q", "-b", "main", main]);
    git(main, "config", "user.email", "test@example.com");
    git(main, "config", "user.name", "test");
    await writeFile(join(main, "a.txt"), "a\n");
    git(main, "add", "-A");
    git(main, "commit", "-q", "-m", "base");
    git(main, "worktree", "add", "-q", "-b", "nao/notes", own);
    git(own, "config", "user.email", "test@example.com");
    await writeFile(join(own, "draft.md"), "途中\n");
    await writeFile(join(main, "shared.md"), "誰かの変更\n");

    const tree = await gitWorktrees.find(join(own, "draft.md"));
    assert.equal(tree?.linked, true);
    assert.equal(tree?.branch, "nao/notes");
    assert.equal(
      (await gitWorktrees.find(join(main, "shared.md")))?.linked,
      false,
    );

    const saved = await checkpoint(
      gitWorktrees,
      [join(own, "draft.md"), join(main, "shared.md")],
      wipMessage({
        name: "ナオ",
        why: "利用枠で止まりました",
        said: "下書き",
        turnId: "t1",
      }),
    );
    assert.equal(saved.commits.length, 1);
    assert.equal(saved.commits[0]?.branch, "nao/notes");
    assert.match(git(own, "log", "-1", "--format=%s"), /^wip\(ナオ\)/u);
    assert.equal(git(own, "status", "--porcelain"), "");
    // The shared checkout keeps its change, uncommitted.
    assert.equal(saved.left[0]?.why, "shared");
    assert.match(git(main, "status", "--porcelain"), /shared\.md/u);
    assert.equal(git(main, "log", "-1", "--format=%s"), "base");

    // Whether the branch is in main, for a wait OpenCEO clears itself.
    assert.equal(await gitWorktrees.merged(main, "nao/notes"), false);
    git(main, "merge", "-q", "--ff-only", "nao/notes");
    assert.equal(await gitWorktrees.merged(main, "nao/notes"), true);
    assert.equal(await gitWorktrees.merged(main, "nobody/none"), null);
    assert.equal(await gitWorktrees.merged(main, "--help"), null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a turn keeps one resume however often it stops", () => {
  const first = { id: "s1", resume: { turnId: "t1" } };
  const other = { id: "s2", resume: { turnId: "t2" } };
  const again = { id: "s3", resume: { turnId: "t1" } };
  assert.deepEqual(
    withOneResume([first, other], again).map((one) => one.id),
    ["s2", "s3"],
  );
});

test("the leader's notice names the card, the work kept and who could take it on", () => {
  const card: Handoff = {
    id: "card-1",
    employeeId: "e1",
    turnId: "t1",
    at: "2026-11-06T12:47:00.000Z",
    reason: "limit",
    said: "答えの受け箱を作る",
    commits: [
      { root: "C:\\wt\\mitsuki", branch: "mitsuki/inbox", commit: "24e5fd8" },
    ],
    left: [{ root: "C:\\OpenCEO", changed: 2, why: "shared" }],
    last: "型を直しています",
  };
  const text = handoffNotice({
    handoff: card,
    name: "ミツキ",
    provider: "Codex・OpenAI（月額）",
    project: "OpenCEO",
    back: "01:31ごろ",
    candidates: [{ name: "ナオ", provider: "Claude Code・Anthropic（月額）" }],
  });
  assert.match(text, /ミツキ（Codex・OpenAI（月額））が利用枠で止まりました/u);
  assert.match(text, /戻るのは 01:31ごろ です/u);
  assert.match(text, /ブランチ mitsuki\/inbox（24e5fd8/u);
  assert.match(text, /共有のフォルダなのでコミットしていません/u);
  assert.match(text, /ナオ（Claude Code/u);
  assert.match(text, /handoff: "card-1"/u);
});
