import assert from "node:assert/strict";
import test from "node:test";
import { runId, workItemId } from "../values/identifier.ts";
import { FIRST_SEQUENCE } from "../values/sequence.ts";
import { isStateTransitionError } from "./errors.ts";
import { isRunTerminal, newRun, retryRun, transitionRun } from "./run.ts";
import type { Run, RunState } from "./run.ts";

const ITEM = workItemId("work_demo_0001");
const FIRST_RUN = runId("run_demo_0001");
const SECOND_RUN = runId("run_demo_0002");

function runInState(state: RunState): Run {
  return { ...newRun({ runId: FIRST_RUN, workItemId: ITEM }), state };
}

test("a new run is the first attempt and starts queued", () => {
  const run = newRun({ runId: FIRST_RUN, workItemId: ITEM });
  assert.equal(run.state, "queued");
  assert.equal(run.attempt, FIRST_SEQUENCE);
  assert.equal(Object.isFrozen(run), true);
});

test("the documented happy path reaches completed", () => {
  let run = newRun({ runId: FIRST_RUN, workItemId: ITEM });
  run = transitionRun(run, "provision");
  run = transitionRun(run, "activate");
  run = transitionRun(run, "begin_verification");
  run = transitionRun(run, "complete");
  assert.equal(run.state, "completed");
  assert.equal(isRunTerminal(run), true);
});

test("an approval pause returns to active from both places it can start", () => {
  const fromActive = transitionRun(
    transitionRun(runInState("active"), "request_approval"),
    "resume",
  );
  assert.equal(fromActive.state, "active");
  const fromVerifying = transitionRun(
    transitionRun(runInState("verifying"), "request_approval"),
    "resume",
  );
  assert.equal(fromVerifying.state, "active");
});

test("provisioning can only fail, because it has produced nothing yet", () => {
  assert.equal(
    transitionRun(runInState("provisioning"), "fail").state,
    "failed",
  );
  for (const transition of [
    "cancel",
    "time_out",
    "request_approval",
  ] as const) {
    assert.throws(
      () => transitionRun(runInState("provisioning"), transition),
      (error: unknown) =>
        isStateTransitionError(error) &&
        error.code === "ILLEGAL_STATE_TRANSITION",
    );
  }
});

test("a terminal run cannot be resumed in place", () => {
  for (const state of [
    "completed",
    "failed",
    "cancelled",
    "timed_out",
  ] as const) {
    assert.throws(
      () => transitionRun(runInState(state), "resume"),
      (error: unknown) =>
        isStateTransitionError(error) && error.code === "TERMINAL_STATE",
    );
  }
});

test("a retry opens a new attempt under a new run identity", () => {
  const failed = runInState("failed");
  const retried = retryRun(failed, SECOND_RUN);
  assert.equal(retried.runId, SECOND_RUN);
  assert.equal(retried.workItemId, ITEM);
  assert.equal(retried.state, "queued");
  assert.equal(retried.attempt, 2);
  // The previous attempt keeps its own identity, state, and event stream.
  assert.equal(failed.state, "failed");
  assert.equal(failed.attempt, FIRST_SEQUENCE);
});

test("attempts keep counting across successive retries", () => {
  const third = retryRun(
    { ...retryRun(runInState("timed_out"), SECOND_RUN), state: "failed" },
    runId("run_demo_0003"),
  );
  assert.equal(third.attempt, 3);
});

test("a retry that reuses the previous run identity is refused", () => {
  // Reusing the identity would append a second attempt's facts to the first
  // attempt's event stream, and no consumer could tell them apart.
  assert.throws(
    () => retryRun(runInState("failed"), FIRST_RUN),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "RUN_IDENTITY_REUSED",
  );
});

test("a run that has not finished cannot be retried", () => {
  for (const state of [
    "queued",
    "provisioning",
    "active",
    "awaiting_approval",
    "verifying",
  ] as const) {
    assert.throws(
      () => retryRun(runInState(state), SECOND_RUN),
      (error: unknown) =>
        isStateTransitionError(error) &&
        error.code === "RUN_STILL_ACTIVE" &&
        error.from === state,
    );
  }
});

test("a completed run is never retried, because its effects already exist", () => {
  assert.throws(
    () => retryRun(runInState("completed"), SECOND_RUN),
    (error: unknown) =>
      isStateTransitionError(error) && error.code === "RUN_NOT_RETRYABLE",
  );
});

test("cancelled and timed out runs are retryable", () => {
  assert.equal(retryRun(runInState("cancelled"), SECOND_RUN).state, "queued");
  assert.equal(retryRun(runInState("timed_out"), SECOND_RUN).attempt, 2);
});
