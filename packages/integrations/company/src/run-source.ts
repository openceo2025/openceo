import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import { promisify } from "node:util";
const execute = promisify(execFile);
export interface RunSource {
  readonly status: "known" | "unknown";
  readonly head?: string;
  readonly digest?: string;
  readonly untrackedFiles?: number;
  readonly reason?: string;
}
/** A source identity, not an assertion that a third-party index is synchronized. */
export async function runSource(root: string): Promise<RunSource> {
  try {
    const git = async (args: string[]): Promise<string> =>
      (
        await execute("git", args, {
          cwd: root,
          windowsHide: true,
          encoding: "utf8",
          timeout: 10000,
          maxBuffer: 8 * 1024 * 1024,
        })
      ).stdout;
    const [head, diff, untracked] = await Promise.all([
      git(["rev-parse", "HEAD"]),
      git(["diff", "--binary", "HEAD"]),
      git(["ls-files", "--others", "--exclude-standard", "-z"]),
    ]);
    const hash = createHash("sha256").update(head).update(diff);
    let count = 0,
      total = 0;
    for (const name of untracked
      .split("\0")
      .filter(Boolean)
      .filter((name) => !/^\.codegraph(?:[-/]|$)/u.test(name))
      .sort()) {
      if (count >= 500) throw new Error("file_budget");
      const path = await realpath(join(root, name)),
        rel = relative(await realpath(root), path);
      if (rel.startsWith("..") || isAbsolute(rel))
        throw new Error("outside_root");
      const size = (await stat(path)).size;
      total += size;
      if (size > 2 * 1024 * 1024 || total > 8 * 1024 * 1024)
        throw new Error("byte_budget");
      hash.update(name).update(await readFile(path));
      count += 1;
    }
    return {
      status: "known",
      head: head.trim(),
      digest: hash.digest("hex"),
      untrackedFiles: count,
    };
  } catch {
    return { status: "unknown", reason: "git_or_source_budget_unavailable" };
  }
}
