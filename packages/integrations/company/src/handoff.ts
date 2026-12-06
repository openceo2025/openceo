import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";

import type { RunEvent } from "./bridge.ts";

/**
 * Work that stopped stays where somebody else can pick it up (ADR 0153).
 *
 * When a run ends, OpenCEO itself — not a model — commits what the run left
 * in the employee's own worktree, as `wip:`. Which worktree is read from the
 * run's own events: the files its edit tools and Codex's file changes named.
 * A shared checkout (a repository's main folder) is never committed, because
 * other people's changes are mixed into it; it is only named.
 *
 * At a plan's limit OpenCEO also writes a card — what was asked, what was
 * committed where, the last words, when they are back — and tells the team's
 * leader, who may hand it to somebody awake on another provider.
 */

const EDITING_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);

/** The absolute paths one run event says were written. */
export function writtenPaths(event: RunEvent): string[] {
  const out: string[] = [];
  if (event.kind === "file_change" && Array.isArray(event["changes"])) {
    for (const change of event["changes"] as unknown[]) {
      const path = (change as Record<string, unknown> | null)?.["path"];
      if (typeof path === "string" && isAbsolute(path)) out.push(path);
    }
  }
  if (
    event.kind === "tool_started" &&
    typeof event["tool"] === "string" &&
    EDITING_TOOLS.has(event["tool"])
  ) {
    let input: unknown = event["detail"];
    if (typeof input === "string") {
      try {
        input = JSON.parse(input) as unknown;
      } catch {
        input = null;
      }
    }
    const fields = (input ?? {}) as Record<string, unknown>;
    for (const key of ["file_path", "notebook_path", "path"]) {
      const value = fields[key];
      if (typeof value === "string" && isAbsolute(value)) {
        out.push(value);
        break;
      }
    }
  }
  return out;
}

/** A git worktree a path lies in. */
export interface Worktree {
  readonly root: string;
  /** A linked worktree (`git worktree add`): somebody's own folder. */
  readonly linked: boolean;
  readonly branch: string;
}

/** What OpenCEO does with git when a run ends; a fake in tests. */
export interface WorktreePort {
  find(path: string): Promise<Worktree | null>;
  /** How many paths have changes not committed, 0 when clean. */
  changed(root: string): Promise<number>;
  /** Commits everything as one wip commit; its hash, or null if it could not. */
  commitWip(root: string, message: string): Promise<string | null>;
  /**
   * Whether a branch is in what the folder has checked out (its main), or
   * null when git cannot say (no such branch, not a repository).
   */
  merged(folder: string, branch: string): Promise<boolean | null>;
}

function git(cwd: string, args: readonly string[]): Promise<string | null> {
  return new Promise((done) => {
    execFile(
      "git",
      [...args],
      { cwd, encoding: "utf8", timeout: 30_000, windowsHide: true },
      (error, stdout) => done(error ? null : stdout),
    );
  });
}

/** The real one: git on this PC. */
export const gitWorktrees: WorktreePort = {
  async find(path) {
    let folder = dirname(path);
    while (!existsSync(folder) && dirname(folder) !== folder)
      folder = dirname(folder);
    const out = await git(folder, [
      "rev-parse",
      "--path-format=absolute",
      "--show-toplevel",
      "--git-dir",
      "--git-common-dir",
      "--abbrev-ref",
      "HEAD",
    ]);
    const [root, gitDir, common, branch] = (out ?? "").trim().split(/\r?\n/u);
    if (!root || !gitDir || !common || !branch) return null;
    return {
      root: resolve(root),
      linked: resolve(gitDir) !== resolve(common),
      branch,
    };
  },
  async changed(root) {
    const out = await git(root, ["status", "--porcelain"]);
    return out === null ? 0 : out.split("\n").filter(Boolean).length;
  },
  async commitWip(root, message) {
    // A merge or rebase half done is the employee's to finish, not ours.
    for (const ref of ["MERGE_HEAD", "REBASE_HEAD", "CHERRY_PICK_HEAD"]) {
      if ((await git(root, ["rev-parse", "-q", "--verify", ref])) !== null)
        return null;
    }
    if ((await git(root, ["add", "-A"])) === null) return null;
    if ((await git(root, ["commit", "-q", "-m", message])) === null)
      return null;
    return ((await git(root, ["rev-parse", "--short", "HEAD"])) ?? "").trim();
  },
  async merged(folder, branch) {
    if (!/^[A-Za-z0-9._/-]{1,200}$/u.test(branch) || branch.startsWith("-"))
      return null;
    if ((await git(folder, ["rev-parse", "-q", "--verify", branch])) === null)
      return null;
    return new Promise((done) => {
      execFile(
        "git",
        ["merge-base", "--is-ancestor", branch, "HEAD"],
        { cwd: folder, timeout: 30_000, windowsHide: true },
        (error) => {
          if (!error) done(true);
          else done((error as { code?: unknown }).code === 1 ? false : null);
        },
      );
    });
  },
};

/** What a run left behind, once OpenCEO looked. */
export interface Checkpoint {
  /** Own worktrees committed as wip. */
  readonly commits: readonly {
    readonly root: string;
    readonly branch: string;
    readonly commit: string;
  }[];
  /** Folders with changes OpenCEO did not commit: shared, or it could not. */
  readonly left: readonly {
    readonly root: string;
    readonly changed: number;
    readonly why: "shared" | "failed";
  }[];
}

/** Commits what a run left in its own worktrees; names what it may not. */
export async function checkpoint(
  port: WorktreePort,
  paths: Iterable<string>,
  message: string,
): Promise<Checkpoint> {
  const trees = new Map<string, Worktree>();
  for (const path of paths) {
    const tree = await port.find(path);
    if (tree && !trees.has(tree.root)) trees.set(tree.root, tree);
  }
  const commits: { root: string; branch: string; commit: string }[] = [];
  const left: { root: string; changed: number; why: "shared" | "failed" }[] =
    [];
  for (const tree of trees.values()) {
    const changed = await port.changed(tree.root);
    if (changed === 0) continue;
    if (!tree.linked) {
      left.push({ root: tree.root, changed, why: "shared" });
      continue;
    }
    const commit = await port.commitWip(tree.root, message);
    if (commit) commits.push({ root: tree.root, branch: tree.branch, commit });
    else left.push({ root: tree.root, changed, why: "failed" });
  }
  return { commits, left };
}

/** The wip commit's message: what stopped, why, and what was asked. */
export function wipMessage(input: {
  readonly name: string;
  readonly why: string;
  readonly said: string;
  readonly turnId: string;
}): string {
  const asked = input.said.replace(/\s+/gu, " ").trim().slice(0, 300);
  return [
    `wip(${input.name}): ${input.why}（OpenCEO が途中を保存）`,
    ``,
    `頼まれていたこと: ${asked}`,
    `turn: ${input.turnId}`,
    `この回が終わったときに残っていた変更を、OpenCEO がそのままコミットしました（ADR 0153）。続きはこのブランチから始めてください。`,
  ].join("\n");
}

/**
 * The schedules with one resume for its turn: a second stop of the same turn
 * replaces the first instead of carrying it on twice (ADR 0153).
 */
export function withOneResume<
  T extends { readonly resume?: { readonly turnId: string } },
>(all: readonly T[], resume: T): T[] {
  const turnId = resume.resume?.turnId;
  return [
    ...all.filter((one) => !turnId || one.resume?.turnId !== turnId),
    resume,
  ];
}

/** A card for the work a stopped employee left, for whoever takes it on. */
export interface Handoff {
  readonly id: string;
  readonly employeeId: string;
  readonly turnId: string;
  readonly at: string;
  readonly reason: "limit";
  readonly said: string;
  readonly projectId?: string;
  /** The owner's words the work carried, its approval (ADR 0098). */
  readonly granted?: {
    readonly said: string;
    readonly at: string;
    readonly turnId?: string;
  };
  readonly commits: Checkpoint["commits"];
  readonly left: Checkpoint["left"];
  /** The run's last words, short. */
  readonly last: string;
  /** Who took it on, and when; absent while open. */
  readonly takenBy?: string;
  readonly takenAt?: string;
}

export function isHandoff(value: unknown): value is Handoff {
  const one = (value ?? {}) as Record<string, unknown>;
  return (
    ["id", "employeeId", "turnId", "at", "said", "last"].every(
      (key) => typeof one[key] === "string",
    ) &&
    one["reason"] === "limit" &&
    Array.isArray(one["commits"]) &&
    Array.isArray(one["left"])
  );
}

/** One candidate to take work on: awake, and on another provider. */
export interface Candidate {
  readonly name: string;
  readonly provider: string;
}

/** What the leader is told about a card (ADR 0153). */
export function handoffNotice(input: {
  readonly handoff: Handoff;
  readonly name: string;
  readonly provider: string;
  readonly project: string;
  /** When they are back, already in words ("01:31ごろ"), or "". */
  readonly back: string;
  readonly candidates: readonly Candidate[];
}): string {
  const { handoff } = input;
  const where = handoff.commits.length
    ? handoff.commits
        .map((one) => `ブランチ ${one.branch}（${one.commit}、${one.root}）`)
        .join("、")
    : "コミットした作業フォルダはありません";
  const left = handoff.left.length
    ? `未コミットのまま: ${handoff.left
        .map(
          (one) =>
            `${one.root}（${String(one.changed)}件、${one.why === "shared" ? "共有のフォルダなのでコミットしていません" : "コミットできませんでした"}）`,
        )
        .join("、")}`
    : "";
  return [
    `OpenCEO: ${input.name}（${input.provider}）が利用枠で止まりました。${input.back ? `戻るのは ${input.back} です。` : "いつ戻るかは分かりません。"}`,
    `頼まれていたこと: ${handoff.said.slice(0, 600)}`,
    `プロジェクト: ${input.project || "（会話）"}`,
    `途中の作業: ${where}`,
    ...(left ? [left] : []),
    `最後の言葉: ${handoff.last || "（ありません）"}`,
    input.candidates.length
      ? `引き継げる人（起きていて、別の契約）: ${input.candidates.map((one) => `${one.name}（${one.provider}）`).join("、")}`
      : `引き継げる人: いま起きていて別の契約の人は、チームにいません。`,
    `チームのリーダーとして決めてください。引き継ぐなら、assign_work に handoff: "${handoff.id}" を付けて回してください。元の人の再開の予約は取り消され、同じ仕事が2回動きません。回された人は、上のブランチから続けます。待つなら、その理由を一言で社長に報告してください。`,
  ].join("\n");
}
