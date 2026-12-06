import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  clearModules,
  hasChanges,
  planWorktree,
} from "./lib/agent-worktree.mjs";

/**
 * A working folder of its own for each agent and task (ADR 0096).
 *
 *   corepack pnpm run worktree new <agent> <task> [--base <branch>]
 *   corepack pnpm run worktree done <agent> <task>
 *   corepack pnpm run worktree list
 *
 * `new` makes ../OpenCEO-worktrees/<agent>-<task> on branch <agent>/<task>
 * from the base (the current branch by default) and installs the packages
 * there, never linking another checkout's. `done` removes the folder only
 * when everything in it is committed; the branch stays.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const [command, agent, task, ...rest] = process.argv.slice(2);

function git(args, cwd = root) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) {
    console.error((result.stderr || result.stdout || "").trim());
    process.exit(result.status ?? 1);
  }
  return result.stdout.trim();
}

if (command === "list") {
  console.log(git(["worktree", "list"]));
  process.exit(0);
}

if (command !== "new" && command !== "done") {
  console.error(
    "使い方: worktree new <agent> <task> [--base <branch>] / worktree done <agent> <task> / worktree list",
  );
  process.exit(2);
}

const plan = planWorktree({ repoRoot: root, agent, task });
if ("problem" in plan) {
  console.error(plan.problem);
  process.exit(2);
}

if (command === "new") {
  if (existsSync(plan.folder)) {
    console.error(`もうあります: ${plan.folder}`);
    process.exit(1);
  }
  const at = rest.indexOf("--base");
  const base =
    at >= 0 && rest[at + 1]
      ? rest[at + 1]
      : git(["rev-parse", "--abbrev-ref", "HEAD"]);
  git(["worktree", "add", "-b", plan.branch, plan.folder, base]);
  // Its own packages: a link to another checkout's could be emptied with it.
  const install = spawnSync(
    "corepack",
    ["pnpm", "install", "--frozen-lockfile", "--prefer-offline"],
    {
      cwd: plan.folder,
      stdio: "inherit",
      shell: process.platform === "win32",
    },
  );
  if (install.status !== 0) {
    console.error(
      "パッケージを入れられませんでした。そのフォルダで corepack pnpm install を実行してください。",
    );
    process.exit(install.status ?? 1);
  }
  console.log("");
  console.log(`作業フォルダ: ${plan.folder}`);
  console.log(`ブランチ:     ${plan.branch}（元: ${base}）`);
  console.log(
    "このフォルダで作業し、1件終わるごとにコミットしてください。終わったら worktree done で片付けます。",
  );
  process.exit(0);
}

// done
if (!existsSync(plan.folder)) {
  console.error(`ありません: ${plan.folder}`);
  process.exit(1);
}
if (hasChanges(git(["status", "--porcelain"], plan.folder))) {
  console.error(
    "コミットしていない変更があります。コミットしてから片付けてください。何も消していません。",
  );
  process.exit(1);
}
if (clearModules(plan.folder) === "unlinked") {
  console.log(
    "リンクされた node_modules を外しました（リンク先は残っています）。",
  );
}
git(["worktree", "remove", "--force", plan.folder]);
console.log(
  `片付けました: ${plan.folder}（ブランチ ${plan.branch} は残っています）`,
);
