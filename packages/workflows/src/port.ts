/**
 * The workflow port.
 *
 * Everything here is plain data. No type in this file comes from a workflow
 * engine, and none may: `TMP-001` implements this interface with Temporal, and
 * the moment a `WorkflowHandle` from an SDK leaks through it, every caller is
 * coupled to that SDK and the port has stopped being a boundary (INV-007).
 *
 * The operations are the four an application service actually needs: start a
 * workflow, tell a running one that something happened, ask it to stop, and ask
 * what it is doing. Anything richer belongs behind a specific adapter.
 */

/** The workflow kinds this build knows how to start. */
export const WORKFLOW_TYPES = ["work_item_run"] as const;
export type WorkflowType = (typeof WORKFLOW_TYPES)[number];

/**
 * The status of a workflow execution, in the vocabulary of `Run` in
 * `docs/domain/model.md` rather than any engine's vocabulary.
 */
export const WORKFLOW_STATUSES = [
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
export type WorkflowStatus = (typeof WORKFLOW_STATUSES)[number];

const TERMINAL_STATUSES: readonly WorkflowStatus[] = [
  "completed",
  "failed",
  "cancelled",
  "timed_out",
];

export function isTerminalStatus(status: WorkflowStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** What one run of a work item needs to know before it starts. */
export interface WorkItemRunInput {
  readonly companyId: string;
  readonly projectId: string;
  readonly workItemId: string;
  readonly runId: string;
  readonly correlationId: string;
  /** The actor whose authority the run carries. */
  readonly actorId: string;
  /**
   * The employment doing the work: one model persona through one paying
   * agency (ADR 0038). Every event this run emits is attributed to it.
   *
   * Optional because a run may be started before anybody is assigned to it,
   * and because the durable path has to keep accepting inputs recorded before
   * this field existed.
   */
  readonly employmentId?: string | undefined;
  /**
   * Optional policy data for the durable approval wait. When an activity asks
   * for approval, the authorized application boundary must supply this
   * already-calculated UTC deadline; Workflow code never reads the wall clock.
   */
  readonly approvalExpiresAt?: string;
}

export interface WorkflowStartRequest {
  readonly workflowType: WorkflowType;
  /**
   * The stable execution identity. It is derived from the command's
   * idempotency key, not generated here, so a resent command addresses the
   * execution the first attempt started rather than beginning a second one
   * (INV-006).
   */
  readonly workflowId: string;
  readonly input: WorkItemRunInput;
}

export interface WorkflowStartResult {
  readonly workflowId: string;
  readonly runId: string;
  /** `false` when the workflow already existed and nothing was created. */
  readonly started: boolean;
}

/** Everything a caller may tell a running workflow. */
export type WorkflowSignal =
  | {
      readonly kind: "approval_resolved";
      readonly approvalId: string;
      readonly resolution: "approved" | "rejected" | "expired" | "revoked";
      readonly resolvedBy: string | null;
      /** Must equal the fingerprint the workflow asked about (INV-010). */
      readonly argumentsFingerprint: string;
    }
  | { readonly kind: "cancel"; readonly reasonCode: string };

export interface WorkflowDescription {
  readonly workflowId: string;
  readonly runId: string;
  readonly status: WorkflowStatus;
  readonly attempt: number;
  /** The approval this execution is waiting for, if any. */
  readonly pendingApprovalId: string | null;
  /** A stable code when the execution failed, `null` otherwise. */
  readonly failureCode: string | null;
}

export interface WorkflowClient {
  start(request: WorkflowStartRequest): Promise<WorkflowStartResult>;
  /** Ignored, not an error, when the workflow has already finished. */
  signal(workflowId: string, signal: WorkflowSignal): Promise<void>;
  describe(workflowId: string): Promise<WorkflowDescription | null>;
}
