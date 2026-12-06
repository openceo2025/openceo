import assert from "node:assert/strict";
import test from "node:test";
import { isStateTransitionError } from "./errors.ts";
import type { StateMachine } from "./machine.ts";
import { companyStateMachine } from "./company.ts";
import {
  employeeProfileStateMachine,
  employmentStateMachine,
} from "./employee.ts";
import { projectStateMachine } from "./project.ts";
import { runStateMachine } from "./run.ts";
import { workItemStateMachine } from "./work-item.ts";

/**
 * The expected transition table of every machine, written out rather than read
 * from the implementation. A test that derives its expectation from the code it
 * checks would accept any edit, and these tables are the executable form of
 * `docs/domain/model.md`: changing one has to be a deliberate, reviewed diff.
 */
const EXPECTED_EDGES = {
  company: [
    "active -suspend-> suspended",
    "active -close-> closed",
    "suspended -reinstate-> active",
    "suspended -close-> closed",
  ],
  project: [
    "draft -activate-> active",
    "draft -archive-> archived",
    "active -pause-> paused",
    "active -archive-> archived",
    "paused -resume-> active",
    "paused -archive-> archived",
  ],
  employee_profile: [
    "draft -publish-> available",
    "draft -retire-> retired",
    "available -retire-> retired",
  ],
  employment: [
    "offered -accept-> active",
    "offered -withdraw-> ended",
    "active -suspend-> suspended",
    "active -end-> ended",
    "suspended -reinstate-> active",
    "suspended -end-> ended",
  ],
  work_item: [
    "draft -mark_ready-> ready",
    "ready -start_run-> running",
    "running -request_approval-> waiting_approval",
    "running -begin_verification-> verifying",
    "running -block-> blocked",
    "running -fail-> failed",
    "running -cancel-> cancelled",
    "waiting_approval -consume_approval-> running",
    "verifying -request_approval-> waiting_approval",
    "verifying -accept-> done",
    "blocked -unblock-> ready",
  ],
  run: [
    "queued -provision-> provisioning",
    "provisioning -activate-> active",
    "provisioning -fail-> failed",
    "active -request_approval-> awaiting_approval",
    "active -begin_verification-> verifying",
    "active -fail-> failed",
    "active -cancel-> cancelled",
    "active -time_out-> timed_out",
    "awaiting_approval -resume-> active",
    "verifying -request_approval-> awaiting_approval",
    "verifying -complete-> completed",
  ],
} as const satisfies Record<string, readonly string[]>;

const EXPECTED_TERMINAL_STATES = {
  company: ["closed"],
  project: ["archived"],
  employee_profile: ["retired"],
  employment: ["ended"],
  work_item: ["done", "failed", "cancelled"],
  run: ["completed", "failed", "cancelled", "timed_out"],
} as const satisfies Record<string, readonly string[]>;

const MACHINES: readonly StateMachine<string, string>[] = [
  companyStateMachine,
  projectStateMachine,
  employeeProfileStateMachine,
  employmentStateMachine,
  workItemStateMachine,
  runStateMachine,
];

function expectedEdgesOf(name: string): readonly string[] {
  const table: Record<string, readonly string[]> = EXPECTED_EDGES;
  const edges = table[name];
  assert.ok(edges !== undefined, `no expected edge table for ${name}`);
  return edges;
}

test("every documented machine is covered by this file", () => {
  assert.deepEqual(
    MACHINES.map((machine) => machine.name).sort(),
    Object.keys(EXPECTED_EDGES).sort(),
  );
});

for (const machine of MACHINES) {
  test(`the ${machine.name} machine has exactly the documented edges`, () => {
    // Compared as sets: declaration order is asserted by machine.test.ts and
    // must not force this table to mirror it.
    assert.deepEqual(
      machine.edges
        .map((edge) => `${edge.from} -${edge.transition}-> ${edge.to}`)
        .sort(),
      [...expectedEdgesOf(machine.name)].sort(),
    );
  });

  test(`every ${machine.name} edge is executable`, () => {
    for (const edge of machine.edges) {
      assert.equal(machine.apply(edge.from, edge.transition), edge.to);
      assert.equal(machine.canApply(edge.from, edge.transition), true);
    }
  });

  test(`every illegal ${machine.name} pair is refused`, () => {
    // Exhaustive: the whole state x transition grid, minus the legal edges.
    for (const from of machine.states) {
      for (const transition of machine.transitions) {
        if (machine.canApply(from, transition)) {
          continue;
        }
        const expectedCode = machine.isTerminal(from)
          ? "TERMINAL_STATE"
          : "ILLEGAL_STATE_TRANSITION";
        assert.throws(
          () => machine.apply(from, transition),
          (error: unknown) =>
            isStateTransitionError(error) &&
            error.code === expectedCode &&
            error.machine === machine.name &&
            error.from === from &&
            error.transition === transition,
          `${machine.name}: ${from} + ${transition} should be refused`,
        );
      }
    }
  });

  test(`the ${machine.name} terminal states are the documented ones`, () => {
    const expected: Record<string, readonly string[]> =
      EXPECTED_TERMINAL_STATES;
    assert.deepEqual(
      [...machine.terminalStates].sort(),
      [...(expected[machine.name] ?? [])].sort(),
    );
    for (const state of machine.terminalStates) {
      assert.deepEqual([...machine.allowedTransitions(state)], []);
    }
  });

  test(`no ${machine.name} transition is a silent self loop`, () => {
    // A self loop would let a retried command advance nothing while reporting
    // success, which is exactly the case duplicate delivery has to expose.
    for (const edge of machine.edges) {
      assert.notEqual(
        edge.to,
        edge.from,
        `${machine.name}: ${edge.transition} loops back to ${edge.from}`,
      );
    }
  });
}
