import type { Clock, IdentifierFactory } from "@openceo/application";
import {
  isTerminalStatus,
  type WorkflowClient,
  type WorkflowDescription,
  type WorkflowSignal,
  type WorkflowStartRequest,
  type WorkflowStartResult,
  type WorkItemRunInput,
} from "./port.ts";
import {
  applyCompletion,
  applySignal,
  decide,
  initialRunState,
  type ActivityRequest,
  type ActivityOutcome,
  type RunState,
} from "./workflows/work-item-run.ts";

/**
 * An in-process runner for the work item workflow.
 *
 * This is not Temporal and does not pretend to be. It has no durability, no
 * history, and no worker: if the process stops, every execution here is gone.
 * What it does have is the same port and the same decision function, so the
 * vertical slice can be exercised end to end offline, and `TMP-001` can replace
 * this class without touching a caller (INV-018).
 *
 * The runner is the only part that performs effects, and it performs them
 * through injected ports. It steps a workflow forward synchronously until the
 * workflow says it is waiting or finished, which is what makes a scenario
 * reproducible: there is no timer, no scheduler, and nothing racing.
 */

/**
 * What performing one activity produced.
 *
 * The outcome is what the workflow decides on; the events are the facts the
 * activity observed. They are separate because an activity that failed may
 * still have observed real work — a file was written before the build broke —
 * and discarding those facts would leave the office showing less than happened.
 *
 * Events arrive as a type and a payload. Sequence, identity, and timestamps are
 * assigned by the runner, because an activity that could choose its own
 * sequence numbers could rewrite the order of a stream it does not own.
 */
export interface ActivityExecution {
  readonly outcome: ActivityOutcome;
  readonly events: readonly {
    readonly eventType: string;
    readonly source: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }[];
}

/** Performs one activity. Implemented by the sandbox and agent adapters. */
export interface ActivityExecutor {
  execute(
    request: ActivityRequest,
    input: WorkItemRunInput,
  ): Promise<ActivityExecution>;
}

/** Where a runtime event goes once the runner decides it happened. */
export interface RuntimeEventSink {
  publish(event: Readonly<Record<string, unknown>>): void;
}

export interface LocalRunnerOptions {
  readonly clock: Clock;
  readonly identifiers: IdentifierFactory;
  readonly activities: ActivityExecutor;
  readonly events: RuntimeEventSink;
}

interface Execution {
  readonly workflowId: string;
  readonly runId: string;
  readonly input: WorkItemRunInput;
  state: RunState;
  sequence: number;
  /** Guards against a signal being processed while a step is in flight. */
  advancing: boolean;
}

export class LocalWorkflowRunner implements WorkflowClient {
  readonly #clock: Clock;
  readonly #identifiers: IdentifierFactory;
  readonly #activities: ActivityExecutor;
  readonly #events: RuntimeEventSink;
  readonly #executions = new Map<string, Execution>();

  constructor(options: LocalRunnerOptions) {
    this.#clock = options.clock;
    this.#identifiers = options.identifiers;
    this.#activities = options.activities;
    this.#events = options.events;
  }

  /**
   * Starts an execution, or reports the existing one.
   *
   * The workflow identifier is the identity. A second start for the same
   * identifier returns `started: false` and changes nothing, which is what
   * makes a resent command safe all the way down: the API deduplicates on the
   * idempotency key, and this deduplicates on the identifier derived from it
   * (INV-006).
   */
  async start(request: WorkflowStartRequest): Promise<WorkflowStartResult> {
    const existing = this.#executions.get(request.workflowId);
    if (existing !== undefined) {
      return Object.freeze({
        workflowId: existing.workflowId,
        runId: existing.runId,
        started: false,
      });
    }

    const execution: Execution = {
      workflowId: request.workflowId,
      runId: request.input.runId,
      input: request.input,
      state: initialRunState(),
      sequence: 0,
      advancing: false,
    };
    this.#executions.set(request.workflowId, execution);
    await this.#advance(execution);

    return Object.freeze({
      workflowId: execution.workflowId,
      runId: execution.runId,
      started: true,
    });
  }

  async signal(workflowId: string, signal: WorkflowSignal): Promise<void> {
    const execution = this.#executions.get(workflowId);
    // Signalling a workflow that has finished is normal: the sender could not
    // have known. It is a no-op, not an error.
    if (execution === undefined || isTerminalStatus(execution.state.status)) {
      return;
    }
    const next = applySignal(execution.state, signal);
    if (next === execution.state) {
      return;
    }
    if (signal.kind === "approval_resolved") {
      this.#emit(execution, "approval.resolved", "control-api", {
        approvalId: signal.approvalId,
        resolution: signal.resolution,
        resolvedBy: signal.resolvedBy,
        argumentsFingerprint: signal.argumentsFingerprint,
      });
    }
    execution.state = next;
    await this.#advance(execution);
  }

  async describe(workflowId: string): Promise<WorkflowDescription | null> {
    const execution = this.#executions.get(workflowId);
    if (execution === undefined) {
      return null;
    }
    return Object.freeze({
      workflowId: execution.workflowId,
      runId: execution.runId,
      status: execution.state.status,
      attempt: execution.state.attempt,
      pendingApprovalId: execution.state.pendingApproval?.approvalId ?? null,
      failureCode: execution.state.failureCode,
    });
  }

  /**
   * Drives an execution until it is waiting or finished.
   *
   * The loop is bounded. A decision function that never reached a terminal
   * state would otherwise hang a test with no indication of which rule is
   * wrong, and a bounded loop turns that into a named failure.
   */
  async #advance(execution: Execution): Promise<void> {
    if (execution.advancing) {
      return;
    }
    execution.advancing = true;
    try {
      const maximumSteps = 64;
      for (let step = 0; step < maximumSteps; step += 1) {
        const decision = decide(execution.state, execution.workflowId);

        if (decision.kind === "wait") {
          return;
        }

        if (decision.kind === "finish") {
          if (execution.state.status !== decision.status) {
            execution.state = Object.freeze({
              ...execution.state,
              status: decision.status,
            });
          }
          this.#emitTerminal(execution);
          return;
        }

        if (decision.kind === "request_approval") {
          this.#emit(execution, "approval.requested", "workflow-worker", {
            approvalId: decision.approval.approvalId,
            operation: decision.approval.operation,
            argumentsFingerprint: decision.approval.argumentsFingerprint,
            // A fixed window, computed from the injected clock so a fixture is
            // reproducible. `APR-001` replaces it with a real policy.
            expiresAt: new Date(
              Date.parse(this.#clock.nowUtc()) + APPROVAL_WINDOW_MILLISECONDS,
            ).toISOString(),
            maximumCost: null,
          });
          execution.state = Object.freeze({
            ...execution.state,
            status: "awaiting_approval" as const,
          });
          return;
        }

        const executed = await this.#activities.execute(
          decision.request,
          execution.input,
        );
        // Published before the outcome is applied, so the facts an activity
        // observed reach the stream even when the activity then failed.
        for (const event of executed.events) {
          this.#emit(execution, event.eventType, event.source, event.payload);
        }
        execution.state = applyCompletion(execution.state, {
          activity: decision.request.activity,
          attempt: decision.request.attempt,
          outcome: executed.outcome,
        });
      }
      throw new Error(
        `Workflow ${execution.workflowId} did not settle within ${64} decisions.`,
      );
    } finally {
      execution.advancing = false;
    }
  }

  #emitTerminal(execution: Execution): void {
    if (execution.state.status === "completed") {
      this.#emit(execution, "run.completed", "workflow-worker", {
        workItemId: execution.input.workItemId,
        attempt: 1,
        durationMilliseconds: 0,
      });
      return;
    }
    if (execution.state.status === "failed") {
      this.#emit(execution, "run.failed", "workflow-worker", {
        workItemId: execution.input.workItemId,
        attempt: execution.state.attempt,
        failureCode: execution.state.failureCode ?? "RUN_FAILED",
        retryable: false,
      });
    }
  }

  #emit(
    execution: Execution,
    eventType: string,
    source: string,
    payload: Readonly<Record<string, unknown>>,
  ): void {
    execution.sequence += 1;
    const occurredAt = this.#clock.nowUtc();
    this.#events.publish(
      Object.freeze({
        schemaVersion: 1,
        eventId: this.#identifiers.next("event"),
        eventType,
        aggregateType: "run",
        aggregateId: execution.runId,
        sequence: execution.sequence,
        occurredAt,
        recordedAt: occurredAt,
        correlationId: execution.input.correlationId,
        causationId: execution.workflowId,
        traceId: TRACE_ID,
        source,
        ...(execution.input.employmentId === undefined
          ? {}
          : { employmentId: execution.input.employmentId }),
        visibility: "user",
        payload,
      }),
    );
  }
}

/** How long an approval request stays valid in the local runner. */
const APPROVAL_WINDOW_MILLISECONDS = 60 * 60 * 1000;

/**
 * A fixed trace identifier for locally produced events.
 *
 * `OBS-001` supplies real W3C trace context. Until then a constant is honest
 * about the fact that nothing here is tracing anything, and it keeps the local
 * traces byte-reproducible.
 */
const TRACE_ID = "00000000000000000000000000000001";
