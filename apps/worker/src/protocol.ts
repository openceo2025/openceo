import type {
  ActivityOutcome,
  ActivityRequest,
  WorkflowDescription,
  WorkflowSignal,
  WorkItemRunInput,
} from "@openceo/workflows";

/** The Temporal workflow type registered by this composition root. */
export const TEMPORAL_WORKFLOW_TYPE = "work_item_run" as const;

/** The local queue is explicit so a worker cannot consume another product's work. */
export const TEMPORAL_TASK_QUEUE = "openceo-work-items" as const;

/** Names are plain data shared by the client and the Workflow bundle. */
export const TEMPORAL_SIGNAL_NAME = "openceo.workflow.signal" as const;
export const TEMPORAL_DESCRIPTION_QUERY =
  "openceo.workflow.description" as const;

/** The local infrastructure maps Temporal to this port (INF-001). */
export const DEFAULT_TEMPORAL_ADDRESS = "127.0.0.1:57233" as const;
export const DEFAULT_TEMPORAL_NAMESPACE = "default" as const;

/**
 * The deadline is data supplied by the command/application boundary. The
 * Workflow uses a Temporal timer for waiting, but never reads the wall clock
 * to invent this value (INV-005, INV-010).
 */
export const APPROVAL_WAIT_MILLISECONDS = 60 * 60 * 1000;

export interface TemporalActivityExecution {
  readonly outcome: ActivityOutcome;
  readonly events: readonly {
    readonly eventType: string;
    readonly source: string;
    readonly payload: Readonly<Record<string, unknown>>;
  }[];
}

/**
 * The only Activity port the Workflow knows. Implementations may bind this to
 * the local fake now and to sandbox/agent/database adapters later; no provider
 * SDK type crosses this interface (INV-007).
 */
export interface TemporalRunActivities {
  executeRunActivity(
    request: ActivityRequest,
    input: WorkItemRunInput,
  ): Promise<TemporalActivityExecution>;
  recordRuntimeEvent(event: RuntimeEventRequest): Promise<void>;
}

/**
 * The Workflow owns sequence and stable identity. The Activity owns the
 * timestamp, persistence, and outbox transaction, so event recording remains
 * a side effect with a retry-safe idempotency key (INV-003, INV-006).
 */
export interface RuntimeEventRequest {
  readonly eventId: string;
  readonly eventType: string;
  readonly aggregateType: "run";
  readonly aggregateId: string;
  readonly sequence: number;
  readonly correlationId: string;
  readonly causationId: string;
  readonly traceId: string;
  readonly source: string;
  /** The employment the work is attributed to, when the run has one. */
  readonly employmentId?: string | undefined;
  readonly visibility: "user" | "internal";
  readonly payload: Readonly<Record<string, unknown>>;
}

export type TemporalWorkflowDescription = WorkflowDescription;

export type TemporalWorkflowSignal = WorkflowSignal;

export type {
  ActivityRequest,
  WorkflowDescription,
  WorkflowSignal,
  WorkItemRunInput,
};
