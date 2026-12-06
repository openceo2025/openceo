/**
 * What changed in a work folder over a turn, for the evidence of the state it
 * leaves (ADR 0129). Read with git, read only; a folder that is not a
 * repository, or a git that does not answer, is simply nothing seen.
 *
 * Commits are looked for on every branch, since employees work in worktrees
 * of their own, and they are the commits of that time: another employee's may
 * be among them, and the evidence says so.
 */

import { execFile } from "node:child_process";

import { NO_CHANGES, type FolderChanges } from "./turn-state.ts";

export interface WorkFolderPort {
  changes(folder: string, since: string, until: string): Promise<FolderChanges>;
}

const MOST_COMMITS = 10;
const MOST_FILES = 50;
const TIMEOUT_MS = 5_000;

function git(folder: string, args: readonly string[]): Promise<string> {
  return new Promise((resolve) => {
    execFile(
      "git",
      ["-C", folder, "-c", "core.quotepath=false", ...args],
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 1_000_000 },
      (error, stdout) => {
        resolve(error ? "" : stdout);
      },
    );
  });
}

const linesOf = (text: string): string[] =>
  text
    .split(/\r?\n/u)
    .map((one) => one.trim())
    .filter(Boolean);

export const gitWorkFolder: WorkFolderPort = {
  async changes(folder, since, until) {
    const [log, status] = await Promise.all([
      git(folder, [
        "log",
        "--all",
        `--since=${since}`,
        `--until=${until}`,
        `--max-count=${String(MOST_COMMITS)}`,
        "--format=%h %s",
      ]),
      git(folder, ["status", "--short"]),
    ]);
    if (!log && !status) return NO_CHANGES;
    return {
      commits: linesOf(log),
      files: linesOf(status).slice(0, MOST_FILES),
    };
  },
};
