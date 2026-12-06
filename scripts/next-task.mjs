import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findReadyTasks,
  formatTask,
  readJson,
  validateBacklog,
} from "./lib/backlog.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const backlog = readJson(path.join(repositoryRoot, "tasks", "backlog.json"));
const errors = validateBacklog(backlog);

if (errors.length > 0) {
  console.error("Backlog is invalid:");
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exit(1);
}

const args = process.argv.slice(2);
const jsonOutput = args.includes("--json");
const idFlagIndex = args.indexOf("--id");
const requestedId =
  idFlagIndex >= 0
    ? args[idFlagIndex + 1]
    : args.find((value) => !value.startsWith("--"));

if (idFlagIndex >= 0 && !requestedId) {
  console.error("Usage: npm.cmd run task:show -- TASK-ID");
  process.exit(2);
}

if (requestedId) {
  const task = backlog.tasks.find((candidate) => candidate.id === requestedId);
  if (!task) {
    console.error(`Unknown task: ${requestedId}`);
    process.exit(2);
  }
  console.log(jsonOutput ? JSON.stringify(task, null, 2) : formatTask(task));
  process.exit(0);
}

const activeTasks = backlog.tasks.filter(
  (task) => task.status === "in_progress",
);
if (activeTasks.length === 1) {
  const [task] = activeTasks;
  if (jsonOutput) {
    console.log(JSON.stringify({ mode: "active", tasks: [task] }, null, 2));
  } else {
    console.log("Continue the active task:\n");
    console.log(formatTask(task));
  }
  process.exit(0);
}

const readyTasks = findReadyTasks(backlog);
if (readyTasks.length === 0) {
  const incomplete = backlog.tasks.filter(
    (task) => !["done", "cancelled"].includes(task.status),
  );
  if (jsonOutput) {
    console.log(
      JSON.stringify({ mode: "none", tasks: [], incomplete }, null, 2),
    );
  } else if (incomplete.length === 0) {
    console.log("No incomplete tasks remain.");
  } else {
    console.log(
      "No dependency-ready task exists. Inspect blocked tasks and dependencies.",
    );
  }
  process.exit(0);
}

if (jsonOutput) {
  console.log(JSON.stringify({ mode: "ready", tasks: readyTasks }, null, 2));
} else {
  console.log(
    `Ready tasks (${readyTasks.length}); start the first unless directed otherwise:\n`,
  );
  readyTasks.forEach((task, index) => {
    if (index > 0) {
      console.log("\n---\n");
    }
    console.log(formatTask(task));
  });
}
