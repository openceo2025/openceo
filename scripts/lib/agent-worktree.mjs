import { lstatSync, rmdirSync, rmSync, unlinkSync } from "node:fs";
import path from "node:path";

/**
 * One working folder per agent and task (ADR 0096).
 *
 * Codex and Claude once worked in the same checkout at the same time, and
 * one's uncommitted changes were mixed with the other's (the new-world
 * branch, 2026-10-25). Each agent now works in a git worktree of its own,
 * beside the repository, on a branch of its own:
 *
 *   ../OpenCEO-worktrees/<agent>-<task>   on branch <agent>/<task>
 */

const AGENT = /^[a-z][a-z0-9-]{1,19}$/u;
const TASK = /^[a-z0-9][a-z0-9-]{0,47}$/u;

/** Where a task's folder and branch are, or why the names are refused. */
export function planWorktree({ repoRoot, agent, task }) {
  if (!AGENT.test(String(agent ?? ""))) {
    return {
      problem:
        "agent は小文字の英数字とハイフン（2〜20文字）です。例: codex、claude。",
    };
  }
  if (!TASK.test(String(task ?? ""))) {
    return {
      problem:
        "task は小文字の英数字とハイフン（1〜48文字）です。例: reply-shape。",
    };
  }
  const root = path.resolve(repoRoot);
  return {
    branch: `${agent}/${task}`,
    folder: path.join(
      path.dirname(root),
      `${path.basename(root)}-worktrees`,
      `${agent}-${task}`,
    ),
  };
}

/**
 * Takes a linked `node_modules` (a junction or symbolic link) out of a
 * worktree before it is removed, so removing the worktree can never empty
 * the folder it points to (2026-10-10: the main checkout's was lost so).
 * Returns whether one was taken out.
 */
export function unlinkModules(folder) {
  const modules = path.join(folder, "node_modules");
  let found;
  try {
    found = lstatSync(modules);
  } catch {
    return false;
  }
  if (!found.isSymbolicLink()) return false;
  try {
    // A junction on Windows is removed as an empty folder: only the link.
    rmdirSync(modules);
  } catch {
    unlinkSync(modules);
  }
  return true;
}

/** Whether `git status --porcelain` says something is not committed. */
export function hasChanges(porcelain) {
  return String(porcelain ?? "")
    .split(/\r?\n/u)
    .some((line) => line.trim() !== "");
}

/**
 * Clears a worktree's own packages before git removes the worktree: git
 * cannot delete pnpm's deep paths on Windows ("Filename too long"). A link
 * is only taken out, never followed.
 */
export function clearModules(folder) {
  if (unlinkModules(folder)) return "unlinked";
  const modules = path.join(folder, "node_modules");
  try {
    if (!lstatSync(modules).isDirectory()) return "none";
  } catch {
    return "none";
  }
  rmSync(modules, { recursive: true, force: true, maxRetries: 3 });
  return "removed";
}
