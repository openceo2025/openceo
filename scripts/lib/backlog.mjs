import fs from "node:fs";

export const TASK_STATUSES = new Set([
  "pending",
  "in_progress",
  "blocked",
  "done",
  "cancelled",
]);

export const AGENT_SUITABILITY = new Set([
  "low_effort",
  "high_effort",
  "human_decision",
]);

export const RISK_LEVELS = new Set(["low", "medium", "high", "critical"]);
export const EXTERNAL_EFFECTS = new Set([
  "forbidden",
  "plan_only",
  "requires_explicit_approval",
]);
export const NETWORK_POLICIES = new Set([
  "forbidden",
  "bootstrap_only",
  "explicit_approval",
]);

const TASK_ID_PATTERN = /^[A-Z][A-Z0-9]{1,5}-[0-9]{3}$/;
const MILESTONE_ID_PATTERN = /^M[0-9]+$/;
const INVARIANT_ID_PATTERN = /^INV-[0-9]{3}$/;

export function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf8"));
}

function isNonEmptyString(value) {
  return typeof value === "string" && value.trim().length > 0;
}

function checkStringArray(
  errors,
  taskId,
  field,
  value,
  { allowEmpty = false } = {},
) {
  if (!Array.isArray(value)) {
    errors.push(`${taskId}.${field} must be an array.`);
    return;
  }
  if (!allowEmpty && value.length === 0) {
    errors.push(`${taskId}.${field} must not be empty.`);
  }
  if (value.some((item) => !isNonEmptyString(item))) {
    errors.push(`${taskId}.${field} must contain only non-empty strings.`);
  }
  if (new Set(value).size !== value.length) {
    errors.push(`${taskId}.${field} must not contain duplicates.`);
  }
}

function isSafeRepositoryPath(value) {
  if (!isNonEmptyString(value) || value.includes("\\")) {
    return false;
  }
  if (value.startsWith("/") || /^[A-Za-z]:/.test(value)) {
    return false;
  }
  const segments = value.split("/");
  return !segments.includes("..") && segments[0] !== ".git";
}

function detectDependencyCycles(tasksById) {
  const errors = [];
  const state = new Map();
  const stack = [];

  function visit(taskId) {
    const current = state.get(taskId);
    if (current === "done") {
      return;
    }
    if (current === "visiting") {
      const start = stack.indexOf(taskId);
      const cycle = [...stack.slice(start), taskId];
      errors.push(`Dependency cycle: ${cycle.join(" -> ")}`);
      return;
    }

    state.set(taskId, "visiting");
    stack.push(taskId);
    const task = tasksById.get(taskId);
    if (task) {
      for (const dependencyId of task.depends_on ?? []) {
        if (tasksById.has(dependencyId)) {
          visit(dependencyId);
        }
      }
    }
    stack.pop();
    state.set(taskId, "done");
  }

  for (const taskId of tasksById.keys()) {
    visit(taskId);
  }
  return [...new Set(errors)];
}

export function validateBacklog(backlog) {
  const errors = [];
  if (!backlog || typeof backlog !== "object" || Array.isArray(backlog)) {
    return ["Backlog root must be an object."];
  }
  if (backlog.schema_version !== "1.0.0") {
    errors.push('schema_version must equal "1.0.0".');
  }
  if (backlog.project !== "OpenCEO") {
    errors.push('project must equal "OpenCEO".');
  }
  if (!Array.isArray(backlog.milestones) || backlog.milestones.length === 0) {
    errors.push("milestones must be a non-empty array.");
  }
  if (!Array.isArray(backlog.tasks) || backlog.tasks.length === 0) {
    errors.push("tasks must be a non-empty array.");
    return errors;
  }

  const milestoneIds = new Set();
  for (const milestone of backlog.milestones ?? []) {
    if (!milestone || typeof milestone !== "object") {
      errors.push("Each milestone must be an object.");
      continue;
    }
    if (!MILESTONE_ID_PATTERN.test(milestone.id ?? "")) {
      errors.push(`Invalid milestone id: ${String(milestone.id)}`);
    } else if (milestoneIds.has(milestone.id)) {
      errors.push(`Duplicate milestone id: ${milestone.id}`);
    } else {
      milestoneIds.add(milestone.id);
    }
    if (!isNonEmptyString(milestone.title)) {
      errors.push(`${String(milestone.id)}.title must be a non-empty string.`);
    }
    checkStringArray(
      errors,
      String(milestone.id),
      "exit_criteria",
      milestone.exit_criteria,
    );
  }

  const tasksById = new Map();
  const taskIndexes = new Map();
  backlog.tasks.forEach((task, index) => {
    if (!task || typeof task !== "object" || Array.isArray(task)) {
      errors.push(`Task at index ${index} must be an object.`);
      return;
    }
    const taskId = String(task.id ?? `<index:${index}>`);
    if (!TASK_ID_PATTERN.test(taskId)) {
      errors.push(`Invalid task id: ${taskId}`);
    } else if (tasksById.has(taskId)) {
      errors.push(`Duplicate task id: ${taskId}`);
    } else {
      tasksById.set(taskId, task);
      taskIndexes.set(taskId, index);
    }
  });

  for (const [taskId, task] of tasksById) {
    if (!isNonEmptyString(task.title)) {
      errors.push(`${taskId}.title must be a non-empty string.`);
    }
    if (!milestoneIds.has(task.milestone)) {
      errors.push(
        `${taskId}.milestone references unknown ${String(task.milestone)}.`,
      );
    }
    if (!TASK_STATUSES.has(task.status)) {
      errors.push(`${taskId}.status is invalid: ${String(task.status)}.`);
    }
    if (!Number.isInteger(task.priority) || task.priority < 0) {
      errors.push(`${taskId}.priority must be a non-negative integer.`);
    }
    if (!AGENT_SUITABILITY.has(task.agent_suitability)) {
      errors.push(`${taskId}.agent_suitability is invalid.`);
    }
    if (!RISK_LEVELS.has(task.risk)) {
      errors.push(`${taskId}.risk is invalid.`);
    }
    if (!EXTERNAL_EFFECTS.has(task.external_effects)) {
      errors.push(`${taskId}.external_effects is invalid.`);
    }
    if (!isNonEmptyString(task.outcome)) {
      errors.push(`${taskId}.outcome must be a non-empty string.`);
    }

    checkStringArray(errors, taskId, "depends_on", task.depends_on, {
      allowEmpty: true,
    });
    checkStringArray(errors, taskId, "scope", task.scope);
    checkStringArray(errors, taskId, "non_goals", task.non_goals);
    checkStringArray(errors, taskId, "allowed_paths", task.allowed_paths);
    checkStringArray(errors, taskId, "docs_to_read", task.docs_to_read);
    checkStringArray(errors, taskId, "invariants", task.invariants, {
      allowEmpty: true,
    });
    checkStringArray(
      errors,
      taskId,
      "acceptance_criteria",
      task.acceptance_criteria,
    );
    checkStringArray(errors, taskId, "evidence", task.evidence, {
      allowEmpty: true,
    });

    for (const allowedPath of task.allowed_paths ?? []) {
      if (!isSafeRepositoryPath(allowedPath)) {
        errors.push(
          `${taskId}.allowed_paths contains unsafe path: ${allowedPath}`,
        );
      }
    }
    for (const docPath of task.docs_to_read ?? []) {
      if (!isSafeRepositoryPath(docPath) || /[*?]/.test(docPath)) {
        errors.push(
          `${taskId}.docs_to_read must use an exact safe path: ${docPath}`,
        );
      }
    }
    for (const invariantId of task.invariants ?? []) {
      if (!INVARIANT_ID_PATTERN.test(invariantId)) {
        errors.push(`${taskId}.invariants contains invalid id: ${invariantId}`);
      }
    }

    if (!Array.isArray(task.verification) || task.verification.length === 0) {
      errors.push(`${taskId}.verification must be a non-empty array.`);
    } else {
      for (const [index, verification] of task.verification.entries()) {
        if (!verification || typeof verification !== "object") {
          errors.push(`${taskId}.verification[${index}] must be an object.`);
          continue;
        }
        if (
          !isNonEmptyString(verification.command) ||
          /[\r\n]/.test(verification.command)
        ) {
          errors.push(
            `${taskId}.verification[${index}].command must be one exact line.`,
          );
        }
        if (
          !isSafeRepositoryPath(verification.cwd) &&
          verification.cwd !== "."
        ) {
          errors.push(`${taskId}.verification[${index}].cwd is unsafe.`);
        }
        if (!NETWORK_POLICIES.has(verification.network)) {
          errors.push(`${taskId}.verification[${index}].network is invalid.`);
        }
      }
    }

    if (
      task.agent_suitability === "low_effort" &&
      task.external_effects !== "forbidden"
    ) {
      errors.push(
        `${taskId} is low_effort but external_effects is not forbidden.`,
      );
    }
    if (
      task.agent_suitability === "low_effort" &&
      (task.verification ?? []).some(
        (verification) => verification.network === "explicit_approval",
      )
    ) {
      errors.push(
        `${taskId} is low_effort but has explicit-approval network verification.`,
      );
    }
    if (task.status === "done" && (task.evidence ?? []).length === 0) {
      errors.push(`${taskId} is done but has no evidence.`);
    }
    if (task.status === "blocked" && !isNonEmptyString(task.blocked_reason)) {
      errors.push(`${taskId} is blocked but blocked_reason is empty.`);
    }
    if (
      task.status !== "blocked" &&
      task.blocked_reason !== null &&
      task.blocked_reason !== undefined
    ) {
      errors.push(`${taskId} is not blocked but blocked_reason is not null.`);
    }
  }

  for (const [taskId, task] of tasksById) {
    for (const dependencyId of task.depends_on ?? []) {
      if (!tasksById.has(dependencyId)) {
        errors.push(`${taskId} depends on unknown task ${dependencyId}.`);
        continue;
      }
      if (dependencyId === taskId) {
        errors.push(`${taskId} cannot depend on itself.`);
      }
      if (taskIndexes.get(dependencyId) > taskIndexes.get(taskId)) {
        errors.push(
          `${taskId} depends on ${dependencyId}, which appears later in the backlog.`,
        );
      }
      if (
        ["in_progress", "done"].includes(task.status) &&
        tasksById.get(dependencyId).status !== "done"
      ) {
        errors.push(
          `${taskId} is ${task.status} but dependency ${dependencyId} is not done.`,
        );
      }
    }
  }

  errors.push(...detectDependencyCycles(tasksById));

  const activeTasks = backlog.tasks.filter(
    (task) => task.status === "in_progress",
  );
  if (activeTasks.length > 1) {
    errors.push(
      `Only one task may be in_progress; found ${activeTasks
        .map((task) => task.id)
        .join(", ")}.`,
    );
  }

  return errors;
}

export function findReadyTasks(backlog) {
  const tasksById = new Map(backlog.tasks.map((task) => [task.id, task]));
  return backlog.tasks
    .filter(
      (task) =>
        task.status === "pending" &&
        task.depends_on.every(
          (dependencyId) => tasksById.get(dependencyId)?.status === "done",
        ),
    )
    .sort(
      (left, right) =>
        left.priority - right.priority || left.id.localeCompare(right.id),
    );
}

export function formatTask(task) {
  const lines = [
    `${task.id} — ${task.title}`,
    `status: ${task.status}`,
    `milestone: ${task.milestone}`,
    `suitability: ${task.agent_suitability}`,
    `risk: ${task.risk}`,
    `external effects: ${task.external_effects}`,
    `outcome: ${task.outcome}`,
    `invariants: ${task.invariants.join(", ") || "none"}`,
    "",
    "Read first:",
    ...task.docs_to_read.map((item) => `  - ${item}`),
    "",
    "Allowed paths:",
    ...task.allowed_paths.map((item) => `  - ${item}`),
    "",
    "Scope:",
    ...task.scope.map((item) => `  - ${item}`),
    "",
    "Non-goals:",
    ...task.non_goals.map((item) => `  - ${item}`),
    "",
    "Acceptance criteria:",
    ...task.acceptance_criteria.map((item) => `  - ${item}`),
    "",
    "Verification:",
    ...task.verification.map(
      (item) => `  - [${item.network}] (${item.cwd}) ${item.command}`,
    ),
  ];
  if (task.blocked_reason) {
    lines.push("", `Blocked reason: ${task.blocked_reason}`);
  }
  return lines.join("\n");
}
