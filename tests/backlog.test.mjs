import assert from "node:assert/strict";
import test from "node:test";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  findReadyTasks,
  readJson,
  validateBacklog,
} from "../scripts/lib/backlog.mjs";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function task(overrides = {}) {
  return {
    id: "AA-001",
    title: "Test task",
    milestone: "M0",
    status: "pending",
    priority: 1,
    agent_suitability: "low_effort",
    risk: "low",
    external_effects: "forbidden",
    depends_on: [],
    outcome: "A test outcome.",
    scope: ["One behavior"],
    non_goals: ["No external work"],
    allowed_paths: ["tests/**"],
    docs_to_read: ["AGENTS.md"],
    invariants: [],
    acceptance_criteria: ["A check passes"],
    verification: [
      {
        command: "npm.cmd test",
        cwd: ".",
        network: "forbidden",
      },
    ],
    evidence: [],
    blocked_reason: null,
    ...overrides,
  };
}

function backlog(tasks) {
  return {
    schema_version: "1.0.0",
    project: "OpenCEO",
    milestones: [
      {
        id: "M0",
        title: "Test milestone",
        exit_criteria: ["It exits"],
      },
    ],
    tasks,
  };
}

test("the repository backlog is structurally valid", () => {
  const actual = readJson(path.join(repositoryRoot, "tasks", "backlog.json"));
  assert.deepEqual(validateBacklog(actual), []);
});

test("ready tasks require every dependency to be done", () => {
  const actual = backlog([
    task({ id: "AA-001", status: "done", evidence: ["verified"] }),
    task({ id: "AA-002", priority: 3, depends_on: ["AA-001"] }),
    task({ id: "AA-003", priority: 2, depends_on: ["AA-002"] }),
  ]);
  assert.deepEqual(
    findReadyTasks(actual).map((item) => item.id),
    ["AA-002"],
  );
});

test("duplicate task ids are rejected", () => {
  const errors = validateBacklog(backlog([task(), task()]));
  assert.ok(errors.some((error) => error.includes("Duplicate task id")));
});

test("unknown dependencies and cycles are rejected", () => {
  const unknown = validateBacklog(backlog([task({ depends_on: ["ZZ-999"] })]));
  assert.ok(unknown.some((error) => error.includes("unknown task ZZ-999")));

  const cyclic = validateBacklog(
    backlog([
      task({ id: "AA-001", depends_on: ["AA-002"] }),
      task({ id: "AA-002", depends_on: ["AA-001"] }),
    ]),
  );
  assert.ok(cyclic.some((error) => error.includes("Dependency cycle")));
});

test("done and blocked statuses require evidence", () => {
  const doneErrors = validateBacklog(backlog([task({ status: "done" })]));
  assert.ok(doneErrors.some((error) => error.includes("has no evidence")));

  const blockedErrors = validateBacklog(backlog([task({ status: "blocked" })]));
  assert.ok(
    blockedErrors.some((error) => error.includes("blocked_reason is empty")),
  );
});

test("low-effort tasks cannot contain live external effects", () => {
  const errors = validateBacklog(
    backlog([
      task({
        external_effects: "requires_explicit_approval",
      }),
    ]),
  );
  assert.ok(
    errors.some((error) => error.includes("low_effort but external_effects")),
  );
});
