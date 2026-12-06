import type { RunId, WorkItemId } from "../values/identifier.ts";
import type { Sequence } from "../values/sequence.ts";
import { FIRST_SEQUENCE, nextSequence } from "../values/sequence.ts";
import { StateTransitionError } from "./errors.ts";
import { defineStateMachine } from "./machine.ts";

/**
 * One durable execution attempt, as drawn in `docs/domain/model.md`.
 *
 * `failed`, `cancelled`, and `timed_out` are separate terminal states rather
 * than one failure state with a reason field. They are distinguished by who
 * ends the attempt and what may follow it: a failure is the run's own outcome,
 * a cancellation is a human stop, and a timeout is a policy limit. Collapsing
 * them would make retry policy and billing depend on parsing a free-text
 * reason.
 */
export const RUN_STATES = [
  "queued",
  "provisioning",
  "active",
  "awaiting_approval",
  "verifying",
  "completed",
  "failed",
  "cancelled",
  "timed_out",
] as const;

export type RunState = (typeof RUN_STATES)[number];

export const RUN_TRANSITIONS = [
  "provision",
  "activate",
  "request_approval",
  "resume",
  "begin_verification",
  "complete",
  "fail",
  "cancel",
  "time_out",
] as const;

export type RunTransition = (typeof RUN_TRANSITIONS)[number];

export const runStateMachine = defineStateMachine<RunState, RunTransition>({
  name: "run",
  initialState: "queued",
  states: RUN_STATES,
  transitions: RUN_TRANSITIONS,
  edges: {
    queued: { provision: "provisioning" },
    // Provisioning can only fail: a sandbox that never came up has produced
    // nothing to verify, approve, or cancel.
    provisioning: { activate: "active", fail: "failed" },
    active: {
      request_approval: "awaiting_approval",
      begin_verification: "verifying",
      fail: "failed",
      cancel: "cancelled",
      time_out: "timed_out",
    },
    // `resume` is the return edge for both approval pauses. See
    // docs/decisions/0006-foundation-lifecycle-states.md: without it an
    // approved run could never continue.
    awaiting_approval: { resume: "active" },
    verifying: { complete: "completed", request_approval: "awaiting_approval" },
    completed: {},
    failed: {},
    cancelled: {},
    timed_out: {},
  },
});

/**
 * A run reduced to identity, attempt position, and state.
 *
 * `attempt` reuses {@link Sequence} because it is the same kind of value as an
 * event position: a one-based counter where zero would mean "no attempt yet"
 * and where a repaired or reordered value would corrupt deduplication.
 */
export interface Run {
  readonly runId: RunId;
  readonly workItemId: WorkItemId;
  readonly attempt: Sequence;
  readonly state: RunState;
}

export function newRun(input: {
  readonly runId: RunId;
  readonly workItemId: WorkItemId;
}): Run {
  return Object.freeze({
    runId: input.runId,
    workItemId: input.workItemId,
    attempt: FIRST_SEQUENCE,
    state: runStateMachine.initialState,
  });
}

export function transitionRun(run: Run, transition: RunTransition): Run {
  const state = runStateMachine.apply(run.state, transition);
  return Object.freeze({ ...run, state });
}

export function isRunTerminal(run: Run): boolean {
  return runStateMachine.isTerminal(run.state);
}

/**
 * Opens the next attempt for the same work item.
 *
 * A terminal run is never reopened. Its events, its sequence, and its artifacts
 * describe one attempt, and appending a second attempt's facts to that stream
 * would leave consumers unable to tell which attempt produced what (INV-004,
 * INV-014). The successor therefore needs its own run identity, which the
 * caller must supply and which must differ from the previous one.
 *
 * `completed` is refused because its side effects already exist: re-running it
 * would publish, charge, or commit a second time. A completed attempt that
 * turned out to be wrong is corrected by new work, not by repeating the old.
 */
export function retryRun(previous: Run, nextRunId: RunId): Run {
  if (!isRunTerminal(previous)) {
    throw new StateTransitionError(
      "RUN_STILL_ACTIVE",
      "A run that has not reached a terminal state cannot be retried.",
      { machine: "run", from: previous.state, transition: "retry" },
    );
  }
  if (previous.state === "completed") {
    throw new StateTransitionError(
      "RUN_NOT_RETRYABLE",
      "A completed run cannot be retried.",
      { machine: "run", from: previous.state, transition: "retry" },
    );
  }
  if (nextRunId === previous.runId) {
    throw new StateTransitionError(
      "RUN_IDENTITY_REUSED",
      "A new run attempt must use a new run identity.",
      { machine: "run", from: previous.state, transition: "retry" },
    );
  }
  return Object.freeze({
    runId: nextRunId,
    workItemId: previous.workItemId,
    attempt: nextSequence(previous.attempt),
    state: runStateMachine.initialState,
  });
}
