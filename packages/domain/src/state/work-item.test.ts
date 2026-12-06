import assert from "node:assert/strict";
import test from "node:test";
import { isDomainError } from "../errors.ts";
import { idempotencyKey } from "../values/idempotency-key.ts";
import { projectId, runId, workItemId } from "../values/identifier.ts";
import { isStateTransitionError } from "./errors.ts";
import {
  isWorkItemTerminal,
  newWorkItem,
  startWorkItemRun,
  transitionWorkItem,
  workItemStateMachine,
} from "./work-item.ts";
import type { WorkItem } from "./work-item.ts";

const ITEM = workItemId("work_demo_0001");
const PROJECT = projectId("project_demo_01");
const FIRST_RUN = runId("run_demo_0001");
const SECOND_RUN = runId("run_demo_0002");
const START_KEY = idempotencyKey("work_demo_0001:start:1");
const OTHER_KEY = idempotencyKey("work_demo_0001:start:2");

function readyItem(): WorkItem {
  return transitionWorkItem(
    newWorkItem({ workItemId: ITEM, projectId: PROJECT }),
    "mark_ready",
  );
}

test("a new work item starts in draft with no run", () => {
  const item = newWorkItem({ workItemId: ITEM, projectId: PROJECT });
  assert.equal(item.state, "draft");
  assert.equal(item.currentRunId, null);
  assert.equal(item.startIdempotencyKey, null);
  assert.equal(Object.isFrozen(item), true);
});

test("a transition returns a new record and leaves the previous one untouched", () => {
  const draft = newWorkItem({ workItemId: ITEM, projectId: PROJECT });
  const ready = transitionWorkItem(draft, "mark_ready");
  assert.equal(ready.state, "ready");
  assert.equal(draft.state, "draft");
  assert.equal(ready.workItemId, draft.workItemId);
});

test("starting a run records the run identity and the key that created it", () => {
  const result = startWorkItemRun(readyItem(), {
    runId: FIRST_RUN,
    idempotencyKey: START_KEY,
  });
  assert.equal(result.alreadyStarted, false);
  assert.equal(result.runId, FIRST_RUN);
  assert.equal(result.workItem.state, "running");
  assert.equal(result.workItem.currentRunId, FIRST_RUN);
  assert.equal(result.workItem.startIdempotencyKey, START_KEY);
});

test("a retry with the same key returns the first run and creates nothing", () => {
  const started = startWorkItemRun(readyItem(), {
    runId: FIRST_RUN,
    idempotencyKey: START_KEY,
  });
  // A caller that timed out normally generates a fresh run identity. The key,
  // not the identity, decides that this is the same intent, so the second run
  // identity must be discarded rather than started.
  const retried = startWorkItemRun(started.workItem, {
    runId: SECOND_RUN,
    idempotencyKey: START_KEY,
  });
  assert.equal(retried.alreadyStarted, true);
  assert.equal(retried.runId, FIRST_RUN);
  assert.equal(retried.workItem, started.workItem);
});

test("a different key cannot start a second run while one is running", () => {
  const started = startWorkItemRun(readyItem(), {
    runId: FIRST_RUN,
    idempotencyKey: START_KEY,
  });
  assert.throws(
    () =>
      startWorkItemRun(started.workItem, {
        runId: SECOND_RUN,
        idempotencyKey: OTHER_KEY,
      }),
    (error: unknown) =>
      isStateTransitionError(error) &&
      error.code === "ILLEGAL_STATE_TRANSITION" &&
      error.from === "running",
  );
});

test("a work item unblocked back to ready accepts a new run identity", () => {
  const started = startWorkItemRun(readyItem(), {
    runId: FIRST_RUN,
    idempotencyKey: START_KEY,
  });
  const blocked = transitionWorkItem(started.workItem, "block");
  const readyAgain = transitionWorkItem(blocked, "unblock");
  const restarted = startWorkItemRun(readyAgain, {
    runId: SECOND_RUN,
    idempotencyKey: OTHER_KEY,
  });
  assert.equal(restarted.alreadyStarted, false);
  assert.equal(restarted.workItem.currentRunId, SECOND_RUN);
});

test("start_run cannot be taken through the plain transition function", () => {
  // Otherwise a caller could advance the state and leave the item running with
  // no recorded run, which nothing downstream could reconcile.
  assert.throws(
    () =>
      transitionWorkItem(
        readyItem(),
        "start_run" as Parameters<typeof transitionWorkItem>[1],
      ),
    (error: unknown) =>
      isDomainError(error) && error.code === "RUN_IDENTITY_REQUIRED",
  );
});

test("a record with a start key but no run identity is reported, not repaired", () => {
  const corrupted = {
    ...readyItem(),
    startIdempotencyKey: START_KEY,
  } as WorkItem;
  assert.throws(
    () =>
      startWorkItemRun(corrupted, {
        runId: FIRST_RUN,
        idempotencyKey: START_KEY,
      }),
    (error: unknown) =>
      isDomainError(error) && error.code === "INCONSISTENT_WORK_ITEM",
  );
});

test("the full documented happy path runs end to end", () => {
  let item = readyItem();
  item = startWorkItemRun(item, {
    runId: FIRST_RUN,
    idempotencyKey: START_KEY,
  }).workItem;
  item = transitionWorkItem(item, "request_approval");
  item = transitionWorkItem(item, "consume_approval");
  item = transitionWorkItem(item, "begin_verification");
  item = transitionWorkItem(item, "accept");
  assert.equal(item.state, "done");
  assert.equal(isWorkItemTerminal(item), true);
});

test("a terminal work item refuses every transition", () => {
  const done = { ...readyItem(), state: "done" } as WorkItem;
  for (const transition of workItemStateMachine.transitions) {
    if (transition === "start_run") {
      continue;
    }
    assert.throws(
      () => transitionWorkItem(done, transition),
      (error: unknown) =>
        isStateTransitionError(error) && error.code === "TERMINAL_STATE",
    );
  }
  assert.throws(
    () =>
      startWorkItemRun(done, {
        runId: SECOND_RUN,
        idempotencyKey: OTHER_KEY,
      }),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "TERMINAL_STATE",
  );
});
