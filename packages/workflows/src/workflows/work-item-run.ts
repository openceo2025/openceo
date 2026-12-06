import type { WorkflowSignal, WorkflowStatus } from "../port.ts";

/**
 * The decision function for one run of a work item.
 *
 * This module is pure. It reads no clock, opens no socket, touches no file, and
 * generates no random value — `check:boundaries` enforces that mechanically for
 * everything under `workflows/`, because a workflow that reads the wall clock
 * produces a different history on replay and a durable engine can no longer
 * reconstruct what it decided (INV-005).
 *
 * Nothing here performs a side effect either. It returns a *decision*: the
 * activity that should happen next, or the fact that it is waiting, or that it
 * is finished. The runner performs it and feeds back the result. That split is
 * what makes retry, cancellation, and approval waits testable without waiting.
 */

/** The activities this workflow may schedule. A closed set, in order. */
export const RUN_ACTIVITIES = [
  "provision_sandbox",
  "execute_agent",
  "verify_build",
  "record_artifact",
] as const;
export type RunActivity = (typeof RUN_ACTIVITIES)[number];

export interface ActivityRequest {
  readonly activity: RunActivity;
  readonly attempt: number;
  /**
   * A stable key for this exact attempt of this exact activity. An activity is
   * retried by re-executing it, so it needs a key the adapter can use to
   * recognise a repeat rather than to spend twice (INV-006).
   */
  readonly idempotencyKey: string;
}

export type ActivityOutcome =
  | { readonly kind: "succeeded" }
  /**
   * The activity is not finished: it needs a bound approval first. The
   * fingerprint identifies the exact arguments being approved, so an approval
   * for different arguments cannot resolve this pause (INV-010).
   */
  | {
      readonly kind: "approval_required";
      readonly approvalId: string;
      readonly operation: string;
      readonly argumentsFingerprint: string;
    }
  | {
      readonly kind: "failed";
      readonly failureCode: string;
      readonly retryable: boolean;
    };

export interface ActivityCompletion {
  readonly activity: RunActivity;
  readonly attempt: number;
  readonly outcome: ActivityOutcome;
}

/**
 * The whole state of an execution.
 *
 * It is a plain value that can be serialized, compared, and restored, so a test
 * can assert on it and a durable implementation can persist it. Nothing about
 * it is derived from when it happened.
 */
export interface RunState {
  readonly status: WorkflowStatus;
  /** Index into {@link RUN_ACTIVITIES} of the step being worked on. */
  readonly step: number;
  /** Attempts made at the current step, one-based. */
  readonly attempt: number;
  readonly pendingApproval: PendingApproval | null;
  readonly failureCode: string | null;
  /** Set once a cancel signal arrives; acted on at the next decision point. */
  readonly cancellationReason: string | null;
}

export interface PendingApproval {
  readonly approvalId: string;
  readonly operation: string;
  readonly argumentsFingerprint: string;
  /** The step that will resume once the approval is granted. */
  readonly step: number;
}

export type Decision =
  | { readonly kind: "schedule"; readonly request: ActivityRequest }
  | {
      readonly kind: "request_approval";
      readonly approval: PendingApproval;
    }
  /** Nothing to do until a signal arrives. */
  | { readonly kind: "wait" }
  | { readonly kind: "finish"; readonly status: WorkflowStatus };

/**
 * How many attempts one activity gets before the run fails.
 *
 * Retries are bounded and the bound is a constant, not a policy read from
 * somewhere: an unbounded retry against a failing provider is how a run turns
 * into an open-ended bill.
 */
export const MAXIMUM_ATTEMPTS = 3;

export function initialRunState(): RunState {
  return Object.freeze({
    status: "queued" as const,
    step: 0,
    attempt: 1,
    pendingApproval: null,
    failureCode: null,
    cancellationReason: null,
  });
}

/** The status a run holds while working on a given step. */
function statusForStep(step: number): WorkflowStatus {
  if (step === 0) {
    return "provisioning";
  }
  return step >= 2 ? "verifying" : "active";
}

function activityAt(step: number): RunActivity {
  const activity = RUN_ACTIVITIES[step];
  if (activity === undefined) {
    throw new Error(`No run activity exists at step ${step}.`);
  }
  return activity;
}

/**
 * What should happen next, given only the current state.
 *
 * Cancellation is checked first and everywhere: a cancel that only took effect
 * between certain steps would leave a run spending budget after a person asked
 * it to stop.
 */
export function decide(state: RunState, workflowId: string): Decision {
  if (state.cancellationReason !== null && state.status !== "cancelled") {
    return Object.freeze({
      kind: "finish" as const,
      status: "cancelled" as const,
    });
  }
  if (
    state.status === "completed" ||
    state.status === "failed" ||
    state.status === "cancelled" ||
    state.status === "timed_out"
  ) {
    return Object.freeze({ kind: "finish" as const, status: state.status });
  }
  if (state.pendingApproval !== null) {
    return state.status === "awaiting_approval"
      ? Object.freeze({ kind: "wait" as const })
      : Object.freeze({
          kind: "request_approval" as const,
          approval: state.pendingApproval,
        });
  }
  if (state.step >= RUN_ACTIVITIES.length) {
    return Object.freeze({
      kind: "finish" as const,
      status: "completed" as const,
    });
  }
  return Object.freeze({
    kind: "schedule" as const,
    request: Object.freeze({
      activity: activityAt(state.step),
      attempt: state.attempt,
      // Derived from identity the caller already has, never generated, so the
      // same attempt of the same step always presents the same key.
      idempotencyKey: `${workflowId}:${activityAt(state.step)}:${state.attempt}`,
    }),
  });
}

/**
 * Folds an activity result into the state.
 *
 * A completion for a step or attempt the run has moved past is ignored rather
 * than applied. Activity delivery is at-least-once, so a late duplicate of an
 * attempt that already succeeded will arrive, and applying it would advance the
 * run twice.
 */
export function applyCompletion(
  state: RunState,
  completion: ActivityCompletion,
): RunState {
  if (
    completion.activity !== RUN_ACTIVITIES[state.step] ||
    completion.attempt !== state.attempt ||
    state.pendingApproval !== null
  ) {
    return state;
  }

  const outcome = completion.outcome;
  if (outcome.kind === "succeeded") {
    const nextStep = state.step + 1;
    const finished = nextStep >= RUN_ACTIVITIES.length;
    return Object.freeze({
      ...state,
      status: finished ? ("completed" as const) : statusForStep(nextStep),
      step: nextStep,
      attempt: 1,
    });
  }

  if (outcome.kind === "approval_required") {
    // The pause is recorded, but the status stays where it was. Moving to
    // `awaiting_approval` here would make the next decision "wait", and nobody
    // would ever be told what is being waited for. The runner sets the status
    // once it has published the request.
    return Object.freeze({
      ...state,
      pendingApproval: Object.freeze({
        approvalId: outcome.approvalId,
        operation: outcome.operation,
        argumentsFingerprint: outcome.argumentsFingerprint,
        step: state.step,
      }),
    });
  }

  // A failure that cannot succeed on a retry ends the run immediately. Retrying
  // it would spend the remaining attempts to learn what the first one said.
  if (!outcome.retryable || state.attempt >= MAXIMUM_ATTEMPTS) {
    return Object.freeze({
      ...state,
      status: "failed" as const,
      failureCode: outcome.failureCode,
    });
  }
  return Object.freeze({
    ...state,
    status: statusForStep(state.step),
    attempt: state.attempt + 1,
  });
}

/**
 * Folds a signal into the state.
 *
 * An approval only resolves the pause when its identity *and* its fingerprint
 * match what was asked. A resolution carrying a different fingerprint approved
 * different arguments, and accepting it would let a person's approval of one
 * operation authorize another (INV-010).
 */
export function applySignal(state: RunState, signal: WorkflowSignal): RunState {
  if (signal.kind === "cancel") {
    // Recorded rather than applied, so that the transition happens at the next
    // decision point and the run has exactly one place where it stops.
    return state.cancellationReason === null
      ? Object.freeze({ ...state, cancellationReason: signal.reasonCode })
      : state;
  }

  const pending = state.pendingApproval;
  if (
    pending === null ||
    pending.approvalId !== signal.approvalId ||
    pending.argumentsFingerprint !== signal.argumentsFingerprint
  ) {
    return state;
  }

  if (signal.resolution === "approved") {
    return Object.freeze({
      ...state,
      status: statusForStep(pending.step),
      pendingApproval: null,
      // The approved attempt is redone, now that it is allowed to proceed.
      attempt: state.attempt + 1,
    });
  }
  return Object.freeze({
    ...state,
    status: "failed" as const,
    pendingApproval: null,
    failureCode: `APPROVAL_${signal.resolution.toUpperCase()}`,
  });
}
