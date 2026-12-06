import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readJson, validateBacklog } from "./lib/backlog.mjs";
import { findOutsideScope } from "./lib/task-scope.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const taskId = process.argv[2];

if (!taskId) {
  console.error("Usage: npm.cmd run task:verify -- TASK-ID");
  process.exit(2);
}

const backlog = readJson(path.join(repositoryRoot, "tasks", "backlog.json"));
const backlogErrors = validateBacklog(backlog);
if (backlogErrors.length > 0) {
  console.error("Cannot verify scope because backlog validation failed:");
  backlogErrors.forEach((error) => console.error(`- ${error}`));
  process.exit(1);
}

const task = backlog.tasks.find((candidate) => candidate.id === taskId);
if (!task) {
  console.error(`Unknown task: ${taskId}`);
  process.exit(2);
}

function gitPaths(args) {
  const result = spawnSync("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
    shell: false,
  });
  if (result.status !== 0) {
    console.error(result.stderr.trim() || `git ${args.join(" ")} failed.`);
    process.exit(result.status ?? 1);
  }
  return result.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .map((value) => value.replaceAll("\\", "/"));
}

const changedPaths = [
  ...new Set([
    ...gitPaths(["diff", "--name-only", "--diff-filter=ACDMRTUXB"]),
    ...gitPaths(["diff", "--cached", "--name-only", "--diff-filter=ACDMRTUXB"]),
    ...gitPaths(["ls-files", "--others", "--exclude-standard"]),
  ]),
].sort();

const outsideScope = findOutsideScope(changedPaths, task.allowed_paths);
if (outsideScope.length > 0) {
  console.error(`${taskId} has changes outside allowed_paths:`);
  outsideScope.forEach((changedPath) => console.error(`- ${changedPath}`));
  process.exit(1);
}

console.log(
  `${taskId} scope check passed: ${changedPaths.length} changed path(s), ` +
    `${task.allowed_paths.length} allowed rule(s).`,
);
