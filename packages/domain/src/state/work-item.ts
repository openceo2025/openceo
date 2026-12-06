import { DomainError } from "../errors.ts";
import type { IdempotencyKey } from "../values/idempotency-key.ts";
import type { ProjectId, RunId, WorkItemId } from "../values/identifier.ts";
import { defineStateMachine } from "./machine.ts";

/**
 * The reviewable unit of work, exactly as drawn in `docs/domain/model.md`.
 *
 * `blocked` means a human decision or an external condition is missing. It is
 * not a retry state: a transient failure keeps the item `running` and is
 * handled by the workflow, because an item that lands in `blocked` is asking a
 * person for something and would otherwise wait forever for nobody.
 */
export const WORK_ITEM_STATES = [
  "draft",
  "ready",
  "running",
  "waiting_approval",
  "verifying",
  "blocked",
  "done",
  "failed",
  "cancelled",
] as const;

export type WorkItemState = (typeof WORK_ITEM_STATES)[number];

export const WORK_ITEM_TRANSITIONS = [
  "mark_ready",
  "start_run",
  "request_approval",
  "consume_approval",
  "begin_verification",
  "accept",
  "block",
  "unblock",
  "fail",
  "cancel",
] as const;

export type WorkItemTransition = (typeof WORK_ITEM_TRANSITIONS)[number];

/**
 * The documented edges and nothing more. An undrawn edge such as
 * `draft -> cancelled` is deliberately absent: adding it here would change the
 * product's review model without an ADR, and a missing edge fails loudly while
 * an invented one fails silently.
 */
export const workItemStateMachine = defineStateMachine<
  WorkItemState,
  WorkItemTransition
>({
  name: "work_item",
  initialState: "draft",
  states: WORK_ITEM_STATES,
  transitions: WORK_ITEM_TRANSITIONS,
  edges: {
    draft: { mark_ready: "ready" },
    ready: { start_run: "running" },
    running: {
      request_approval: "waiting_approval",
      begin_verification: "verifying",
      block: "blocked",
      fail: "failed",
      cancel: "cancelled",
    },
    waiting_approval: { consume_approval: "running" },
    // Verification may itself need an exact human approval, for example before
    // a publish step, which is why it can return to `waiting_approval`.
    verifying: { accept: "done", request_approval: "waiting_approval" },
    blocked: { unblock: "ready" },
    done: {},
    failed: {},
    cancelled: {},
  },
});

/**
 * A work item reduced to what the Foundation state rules need.
 *
 * Scope, acceptance criteria, budget policy, and ownership belong to
 * persistence and authorization tasks. Keeping them out means this module can
 * stay pure and can be replayed inside a Temporal Workflow.
 */
export interface WorkItem {
  readonly workItemId: WorkItemId;
  readonly projectId: ProjectId;
  readonly state: WorkItemState;
  /** The run created by `start_run`, or `null` before the first attempt. */
  readonly currentRunId: RunId | null;
  /** The key that created {@link currentRunId}, or `null` before it exists. */
  readonly startIdempotencyKey: IdempotencyKey | null;
}

export function newWorkItem(input: {
  readonly workItemId: WorkItemId;
  readonly projectId: ProjectId;
}): WorkItem {
  return Object.freeze({
    workItemId: input.workItemId,
    projectId: input.projectId,
    state: workItemStateMachine.initialState,
    currentRunId: null,
    startIdempotencyKey: null,
  });
}

/**
 * Applies a transition that carries no extra data.
 *
 * `start_run` is refused here because it also has to establish run identity;
 * use {@link startWorkItemRun}. Splitting them keeps a caller from advancing the
 * state and forgetting to record which run the item is now waiting on.
 */
export function transitionWorkItem(
  workItem: WorkItem,
  transition: Exclude<WorkItemTransition, "start_run">,
): WorkItem {
  if ((transition as WorkItemTransition) === "start_run") {
    throw new DomainError(
      "RUN_IDENTITY_REQUIRED",
      "Starting a work item run requires a run identity and an idempotency key.",
      { details: { machine: "work_item", transition } },
    );
  }
  const state = workItemStateMachine.apply(workItem.state, transition);
  return Object.freeze({ ...workItem, state });
}

export interface StartWorkItemRunRequest {
  readonly runId: RunId;
  readonly idempotencyKey: IdempotencyKey;
}

export interface StartWorkItemRunResult {
  readonly workItem: WorkItem;
  /** The authoritative run identity, which may predate this request. */
  readonly runId: RunId;
  /** `true` when the request was a retry and created nothing. */
  readonly alreadyStarted: boolean;
}

/**
 * Moves `ready -> running` and binds the item to exactly one run.
 *
 * The idempotency key, not the run identity, decides whether this is a retry
 * (INV-006). A caller that resends a start request after a timeout normally
 * generates a fresh run identity, so comparing run identities would start a
 * second run for the same intent — two sandboxes, two model bills, two sets of
 * side effects. Comparing keys returns the run that already exists and reports
 * that nothing was created.
 */
export function startWorkItemRun(
  workItem: WorkItem,
  request: StartWorkItemRunRequest,
): StartWorkItemRunResult {
  if (
    workItem.startIdempotencyKey !== null &&
    workItem.startIdempotencyKey === request.idempotencyKey
  ) {
    if (workItem.currentRunId === null) {
      // Only startWorkItemRun writes these two fields, and it writes both.
      throw new DomainError(
        "INCONSISTENT_WORK_ITEM",
        "A work item records a start idempotency key without a run identity.",
        { details: { machine: "work_item", reason: "missing_run_identity" } },
      );
    }
    return Object.freeze({
      workItem,
      runId: workItem.currentRunId,
      alreadyStarted: true,
    });
  }
  const state = workItemStateMachine.apply(workItem.state, "start_run");
  return Object.freeze({
    workItem: Object.freeze({
      ...workItem,
      state,
      currentRunId: request.runId,
      startIdempotencyKey: request.idempotencyKey,
    }),
    runId: request.runId,
    alreadyStarted: false,
  });
}

export function isWorkItemTerminal(workItem: WorkItem): boolean {
  return workItemStateMachine.isTerminal(workItem.state);
}
