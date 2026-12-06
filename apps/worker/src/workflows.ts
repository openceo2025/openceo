import {
  condition,
  defineQuery,
  defineSignal,
  proxyActivities,
  setHandler,
  workflowInfo,
} from "@temporalio/workflow";
import {
  applyCompletion,
  applySignal,
  decide,
  initialRunState,
} from "@openceo/workflows/work-item-run";
import type {
  ActivityCompletion,
  ActivityRequest,
  RunState,
  WorkflowDescription,
} from "@openceo/workflows";
import {
  APPROVAL_WAIT_MILLISECONDS,
  TEMPORAL_DESCRIPTION_QUERY,
  TEMPORAL_SIGNAL_NAME,
} from "./protocol.ts";
import type {
  RuntimeEventRequest,
  TemporalRunActivities,
  TemporalWorkflowSignal,
  WorkItemRunInput,
} from "./protocol.ts";
import { traceIdFromCorrelation } from "@openceo/observability";

const runActivities = proxyActivities<TemporalRunActivities>({
  startToCloseTimeout: "5 minutes",
  scheduleToCloseTimeout: "20 minutes",
  // Provider failures are reported as plain outcomes and retried by the
  // deterministic decision function. Exceptions such as a worker crash use
  // this separate bounded Temporal retry policy.
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 2,
    maximumInterval: "1 minute",
  },
});

const eventActivities = proxyActivities<TemporalRunActivities>({
  startToCloseTimeout: "1 minute",
  scheduleToCloseTimeout: "5 minutes",
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 2,
    maximumInterval: "30 seconds",
  },
});

export const workItemRunSignal =
  defineSignal<[TemporalWorkflowSignal]>(TEMPORAL_SIGNAL_NAME);
export const workItemRunDescription = defineQuery<WorkflowDescription>(
  TEMPORAL_DESCRIPTION_QUERY,
);

function description(
  workflowId: string,
  input: WorkItemRunInput,
  state: RunState,
): WorkflowDescription {
  return Object.freeze({
    workflowId,
    runId: input.runId,
    status: state.status,
    attempt: state.attempt,
    pendingApprovalId: state.pendingApproval?.approvalId ?? null,
    failureCode: state.failureCode,
  });
}

/**
 * The durable version of the provider-neutral work-item decision loop.
 *
 * Only Temporal commands, plain state transitions, and Activity results occur
 * here. The Workflow never reads process state, a database, the filesystem,
 * the network, wall-clock time, or randomness. The explicit activity ID is the
 * same idempotency key the pure model gives the adapter, so a worker crash can
 * redeliver an effect without changing what the run means (INV-005, INV-006).
 */
export async function workItemRun(
  input: WorkItemRunInput,
): Promise<WorkflowDescription> {
  const workflowId = workflowInfo().workflowId;
  let state = initialRunState();
  let sequence = 0;
  const acceptedSignals: TemporalWorkflowSignal[] = [];
  const traceId = traceIdFromCorrelation(input.correlationId);

  setHandler(workItemRunDescription, () =>
    description(workflowId, input, state),
  );
  setHandler(workItemRunSignal, (signal) => {
    const next = applySignal(state, signal);
    if (next !== state) {
      state = next;
      acceptedSignals.push(signal);
    }
  });

  const emit = async (
    eventType: string,
    source: string,
    payload: Readonly<Record<string, unknown>>,
  ): Promise<void> => {
    sequence += 1;
    const request: RuntimeEventRequest = {
      eventId: `${workflowId}:event:${sequence}`,
      eventType,
      aggregateType: "run",
      aggregateId: input.runId,
      sequence,
      correlationId: input.correlationId,
      causationId: workflowId,
      traceId,
      source,
      ...(input.employmentId === undefined
        ? {}
        : { employmentId: input.employmentId }),
      visibility: "user",
      payload,
    };
    await eventActivities.recordRuntimeEvent.executeWithOptions(
      { activityId: request.eventId },
      [request],
    );
  };

  const emitAcceptedApprovalSignals = async (): Promise<void> => {
    while (acceptedSignals.length > 0) {
      const signal = acceptedSignals.shift();
      if (signal?.kind === "approval_resolved") {
        await emit("approval.resolved", "control-api", {
          approvalId: signal.approvalId,
          resolution: signal.resolution,
          resolvedBy: signal.resolvedBy,
          argumentsFingerprint: signal.argumentsFingerprint,
        });
      }
    }
  };

  for (let decisionCount = 0; decisionCount < 128; decisionCount += 1) {
    await emitAcceptedApprovalSignals();
    const next = decide(state, workflowId);

    if (next.kind === "finish") {
      if (state.status !== next.status) {
        state = Object.freeze({ ...state, status: next.status });
      }
      if (state.status === "completed") {
        await emit("run.completed", "workflow-worker", {
          workItemId: input.workItemId,
          attempt: 1,
          durationMilliseconds: 0,
        });
      } else if (state.status === "failed") {
        await emit("run.failed", "workflow-worker", {
          workItemId: input.workItemId,
          attempt: state.attempt,
          failureCode: state.failureCode ?? "RUN_FAILED",
          retryable: false,
        });
      }
      return description(workflowId, input, state);
    }

    if (next.kind === "wait") {
      const changed = await condition(
        () =>
          state.pendingApproval === null || state.cancellationReason !== null,
        APPROVAL_WAIT_MILLISECONDS,
      );
      if (!changed && state.pendingApproval !== null) {
        const pending = state.pendingApproval;
        const expired: TemporalWorkflowSignal = {
          kind: "approval_resolved",
          approvalId: pending.approvalId,
          resolution: "expired",
          resolvedBy: null,
          argumentsFingerprint: pending.argumentsFingerprint,
        };
        const expiredState = applySignal(state, expired);
        if (expiredState !== state) {
          state = expiredState;
          acceptedSignals.push(expired);
        }
      }
      continue;
    }

    if (next.kind === "request_approval") {
      // The deadline is calculated by the authorized command/application
      // boundary, not by this Workflow. Missing policy data fails closed.
      if (input.approvalExpiresAt === undefined) {
        state = Object.freeze({
          ...state,
          status: "failed" as const,
          failureCode: "APPROVAL_EXPIRY_MISSING",
        });
        continue;
      }
      await emit("approval.requested", "workflow-worker", {
        approvalId: next.approval.approvalId,
        operation: next.approval.operation,
        argumentsFingerprint: next.approval.argumentsFingerprint,
        expiresAt: input.approvalExpiresAt,
        maximumCost: null,
      });
      // A signal may have been accepted while the event Activity was in
      // flight. Do not overwrite that signal's state with awaiting_approval.
      if (state.pendingApproval !== null) {
        state = Object.freeze({
          ...state,
          status: "awaiting_approval" as const,
        });
      }
      continue;
    }

    const request: ActivityRequest = next.request;
    let executed: Awaited<
      ReturnType<TemporalRunActivities["executeRunActivity"]>
    >;
    try {
      executed = await runActivities.executeRunActivity.executeWithOptions(
        {
          activityId: request.idempotencyKey,
          // The pure model bounds logical attempts. This bounds delivery
          // retries after worker failure without creating an infinite bill.
          retry: {
            maximumAttempts: 3,
            backoffCoefficient: 2,
            maximumInterval: "1 minute",
          },
        },
        [request, input],
      );
    } catch {
      state = Object.freeze({
        ...state,
        status: "failed" as const,
        failureCode: "ACTIVITY_EXECUTION_FAILED",
      });
      continue;
    }

    for (const event of executed.events) {
      await emit(event.eventType, event.source, event.payload);
    }
    const completion: ActivityCompletion = {
      activity: request.activity,
      attempt: request.attempt,
      outcome: executed.outcome,
    };
    state = applyCompletion(state, completion);
  }

  state = Object.freeze({
    ...state,
    status: "failed" as const,
    failureCode: "WORKFLOW_DECISION_LIMIT",
  });
  await emit("run.failed", "workflow-worker", {
    workItemId: input.workItemId,
    attempt: state.attempt,
    failureCode: state.failureCode,
    retryable: false,
  });
  return description(workflowId, input, state);
}

// Temporal registers exported Workflow functions by export name. Keep the
// snake-case contract name stable while retaining the idiomatic TypeScript
// symbol for direct tests and code navigation.
export { workItemRun as work_item_run };
