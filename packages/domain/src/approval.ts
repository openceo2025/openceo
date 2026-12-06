import { DomainError } from "./errors.ts";
import type {
  ActorId,
  ApprovalId,
  CompanyId,
  ProjectId,
  RunId,
} from "./values/identifier.ts";
import {
  actorId,
  approvalId,
  companyId,
  projectId,
  runId,
} from "./values/identifier.ts";
import type { Digest } from "./values/digest.ts";
import { digest } from "./values/digest.ts";
import type { Money } from "./values/money.ts";
import { money } from "./values/money.ts";
import type { UtcTimestamp } from "./values/timestamp.ts";
import { compareUtcTimestamps, utcTimestamp } from "./values/timestamp.ts";

/** One exact, non-standing permission to perform a side effect. */
export const APPROVAL_STATES = [
  "requested",
  "approved",
  "consumed",
  "rejected",
  "expired",
  "revoked",
] as const;
export type ApprovalState = (typeof APPROVAL_STATES)[number];

export const APPROVAL_DECISIONS = ["approved", "rejected"] as const;
export type ApprovalDecision = (typeof APPROVAL_DECISIONS)[number];

/**
 * The values that identify the side effect. Raw arguments are deliberately not
 * retained here: the caller supplies a digest over a canonical representation,
 * and the digest is what is compared and exposed to event consumers.
 */
export interface ApprovalPlan {
  readonly companyId: CompanyId;
  readonly projectId: ProjectId;
  readonly runId: RunId;
  readonly operation: string;
  readonly target: string;
  readonly argumentsFingerprint: Digest;
  readonly artifactDigest: Digest | null;
  readonly maximumCost: Money | null;
  readonly expiresAt: UtcTimestamp;
}

export interface ApprovalPlanInput {
  readonly companyId: unknown;
  readonly projectId: unknown;
  readonly runId: unknown;
  readonly operation: unknown;
  readonly target: unknown;
  readonly argumentsFingerprint: unknown;
  readonly artifactDigest?: unknown;
  readonly maximumCost?: unknown;
  readonly expiresAt: unknown;
}

/** A persisted approval and its immutable side-effect plan. */
export interface ApprovalRequest {
  readonly approvalId: ApprovalId;
  readonly plan: ApprovalPlan;
  /** SHA-256 over {@link canonicalApprovalPlan}; computed at the application edge. */
  readonly planFingerprint: Digest;
  readonly requesterId: ActorId;
  readonly requestedAt: UtcTimestamp;
  readonly state: ApprovalState;
  readonly approverId: ActorId | null;
  readonly resolvedAt: UtcTimestamp | null;
  readonly consumedBy: ActorId | null;
  readonly consumedAt: UtcTimestamp | null;
}

export interface ApprovalRequestInput {
  readonly approvalId: unknown;
  readonly plan: ApprovalPlan;
  readonly planFingerprint: unknown;
  readonly requesterId: unknown;
  readonly requestedAt: unknown;
}

export type ApprovalFailure =
  | "fingerprint_mismatch"
  | "not_requested"
  | "not_approved"
  | "already_consumed"
  | "already_resolved"
  | "already_expired"
  | "already_revoked"
  | "not_expired";

export const APPROVAL_AUDIT_ACTIONS = [
  "requested",
  "approved",
  "rejected",
  "expired",
  "revoked",
  "consumed",
  "duplicate",
  "fingerprint_mismatch",
  "unauthorized",
] as const;
export type ApprovalAuditAction = (typeof APPROVAL_AUDIT_ACTIONS)[number];

/** Append-only operator evidence for every approval attempt. */
export interface ApprovalAuditEntry {
  readonly auditId: string;
  readonly companyId: CompanyId;
  readonly approvalId: ApprovalId;
  readonly action: ApprovalAuditAction;
  readonly actorId: ActorId | null;
  readonly planFingerprint: Digest;
  readonly occurredAt: UtcTimestamp;
  readonly reason: ApprovalFailure | "not_authorized" | null;
}

export type ApprovalEventSource = "control-api" | "workflow-worker" | "system";

interface ApprovalEventContext {
  readonly eventId: string;
  readonly correlationId: string;
  readonly causationId: string;
  readonly traceId: string;
  readonly occurredAt: UtcTimestamp;
  readonly recordedAt: UtcTimestamp;
  readonly source: ApprovalEventSource;
}

/** Safe event drafts contain references and digests, never raw arguments. */
export type ApprovalEventDraft =
  | (ApprovalEventContext & {
      readonly eventType: "approval.requested";
      readonly approvalId: ApprovalId;
      readonly companyId: CompanyId;
      readonly projectId: ProjectId;
      readonly runId: RunId;
      readonly operation: string;
      readonly argumentsFingerprint: Digest;
      readonly expiresAt: UtcTimestamp;
      readonly maximumCost: Money | null;
    })
  | (ApprovalEventContext & {
      readonly eventType: "approval.resolved";
      readonly approvalId: ApprovalId;
      readonly companyId: CompanyId;
      readonly projectId: ProjectId;
      readonly runId: RunId;
      readonly resolution: "approved" | "rejected" | "expired" | "revoked";
      readonly resolvedBy: ActorId | null;
      readonly argumentsFingerprint: Digest;
    });

/** Storage boundary used by the application service and database adapter. */
export interface ApprovalRepository {
  find(scope: {
    readonly companyId: CompanyId;
    readonly approvalId: ApprovalId;
  }): Promise<ApprovalRequest | null>;
  create(input: {
    readonly approval: ApprovalRequest;
    readonly audit: ApprovalAuditEntry;
    readonly event: ApprovalEventDraft;
  }): Promise<ApprovalRequest>;
  /** Conditional update plus audit and event in one transaction. */
  commit(input: {
    readonly expected: ApprovalRequest;
    readonly next: ApprovalRequest;
    readonly audit: ApprovalAuditEntry;
    readonly event: ApprovalEventDraft | null;
  }): Promise<boolean>;
  recordAudit(entry: ApprovalAuditEntry): Promise<void>;
  listAudit(scope: {
    readonly companyId: CompanyId;
    readonly approvalId: ApprovalId;
  }): Promise<readonly ApprovalAuditEntry[]>;
}

export type ApprovalTransitionResult =
  | {
      readonly kind: "changed";
      readonly approval: ApprovalRequest;
      readonly reason: null;
    }
  | {
      readonly kind: "duplicate" | "rejected";
      readonly approval: ApprovalRequest;
      readonly reason: ApprovalFailure;
    };

function invalid(reason: string): never {
  throw new DomainError("INVALID_APPROVAL", "An approval value is invalid.", {
    details: { reason },
  });
}

function requireLabel(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    invalid(`${field}_empty`);
  }
  return value;
}

function copyMoney(value: unknown): Money | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value !== "object") {
    invalid("maximum_cost_not_an_object");
  }
  const candidate = value as Partial<Money>;
  if (typeof candidate.minorUnits !== "bigint") {
    invalid("maximum_cost_not_a_bigint");
  }
  if (candidate.minorUnits < 0n) {
    invalid("maximum_cost_negative");
  }
  return money(candidate.minorUnits, candidate.currency as string);
}

/** Validates and freezes the exact plan used by every approval transition. */
export function createApprovalPlan(input: ApprovalPlanInput): ApprovalPlan {
  const requestedPlan = Object.freeze({
    companyId: companyId(input.companyId),
    projectId: projectId(input.projectId),
    runId: runId(input.runId),
    operation: requireLabel(input.operation, "operation"),
    target: requireLabel(input.target, "target"),
    argumentsFingerprint: digest(input.argumentsFingerprint),
    artifactDigest:
      input.artifactDigest === null || input.artifactDigest === undefined
        ? null
        : digest(input.artifactDigest),
    maximumCost: copyMoney(input.maximumCost),
    expiresAt: utcTimestamp(input.expiresAt),
  });
  return requestedPlan;
}

/**
 * Canonical, non-secret representation of the plan. Property order is explicit
 * rather than delegated to caller object order; money is encoded as a decimal
 * string because JSON cannot represent bigint.
 */
export function canonicalApprovalPlan(plan: ApprovalPlan): string {
  const validated = createApprovalPlan(plan);
  return JSON.stringify({
    companyId: validated.companyId,
    projectId: validated.projectId,
    runId: validated.runId,
    operation: validated.operation,
    target: validated.target,
    argumentsFingerprint: validated.argumentsFingerprint,
    artifactDigest: validated.artifactDigest,
    maximumCost:
      validated.maximumCost === null
        ? null
        : {
            minorUnits: validated.maximumCost.minorUnits.toString(10),
            currency: validated.maximumCost.currency,
          },
    expiresAt: validated.expiresAt,
  });
}

export function approvalPlansMatch(
  left: ApprovalPlan,
  right: ApprovalPlan,
): boolean {
  return canonicalApprovalPlan(left) === canonicalApprovalPlan(right);
}

function assertExpiryAfterRequest(
  requestedAt: UtcTimestamp,
  expiresAt: UtcTimestamp,
): void {
  if (compareUtcTimestamps(expiresAt, requestedAt) <= 0) {
    invalid("expiry_must_be_after_request");
  }
}

/** Creates a requested approval. It has exactly one permitted consumption. */
export function createApprovalRequest(
  input: ApprovalRequestInput,
): ApprovalRequest {
  const plan = createApprovalPlan(input.plan);
  const requestedAt = utcTimestamp(input.requestedAt);
  assertExpiryAfterRequest(requestedAt, plan.expiresAt);
  return Object.freeze({
    approvalId: approvalId(input.approvalId),
    plan,
    planFingerprint: digest(input.planFingerprint),
    requesterId: actorId(input.requesterId),
    requestedAt,
    state: "requested" as const,
    approverId: null,
    resolvedAt: null,
    consumedBy: null,
    consumedAt: null,
  });
}

function changed(
  approval: ApprovalRequest,
  fields: Partial<ApprovalRequest>,
): ApprovalTransitionResult {
  return {
    kind: "changed",
    approval: Object.freeze({ ...approval, ...fields }),
    reason: null,
  };
}

function rejected(
  approval: ApprovalRequest,
  reason: ApprovalFailure,
): ApprovalTransitionResult {
  return { kind: "rejected", approval, reason };
}

function duplicate(
  approval: ApprovalRequest,
  reason: ApprovalFailure,
): ApprovalTransitionResult {
  return { kind: "duplicate", approval, reason };
}

function planMatches(
  approval: ApprovalRequest,
  plan: ApprovalPlan,
  planFingerprint: unknown,
): boolean {
  return (
    approval.planFingerprint === digest(planFingerprint) &&
    approvalPlansMatch(approval.plan, plan)
  );
}

/** Resolves a requested approval, or deterministically records a duplicate. */
export function resolveApproval(
  approval: ApprovalRequest,
  input: {
    readonly plan: ApprovalPlan;
    readonly planFingerprint: unknown;
    readonly decision: ApprovalDecision;
    readonly approverId: unknown;
    readonly resolvedAt: unknown;
  },
): ApprovalTransitionResult {
  const resolvedAt = utcTimestamp(input.resolvedAt);
  if (!planMatches(approval, input.plan, input.planFingerprint)) {
    return rejected(approval, "fingerprint_mismatch");
  }
  if (approval.state !== "requested") {
    return duplicate(
      approval,
      approval.state === "expired"
        ? "already_expired"
        : approval.state === "revoked"
          ? "already_revoked"
          : "already_resolved",
    );
  }
  if (compareUtcTimestamps(resolvedAt, approval.plan.expiresAt) >= 0) {
    return changed(approval, {
      state: "expired",
      resolvedAt,
    });
  }
  return changed(approval, {
    state: input.decision,
    approverId: actorId(input.approverId),
    resolvedAt,
  });
}

/** Expires an approval without attributing the transition to an actor. */
export function expireApproval(
  approval: ApprovalRequest,
  expiredAt: unknown,
): ApprovalTransitionResult {
  const at = utcTimestamp(expiredAt);
  if (approval.state === "expired") {
    return duplicate(approval, "already_expired");
  }
  if (approval.state !== "requested" && approval.state !== "approved") {
    return duplicate(approval, "already_resolved");
  }
  if (compareUtcTimestamps(at, approval.plan.expiresAt) < 0) {
    return rejected(approval, "not_expired");
  }
  return changed(approval, { state: "expired", resolvedAt: at });
}

/** Revokes an approval before it is consumed. */
export function revokeApproval(
  approval: ApprovalRequest,
  revokedAt: unknown,
  revokedBy: unknown,
): ApprovalTransitionResult {
  const at = utcTimestamp(revokedAt);
  if (approval.state === "revoked") {
    return duplicate(approval, "already_revoked");
  }
  if (approval.state !== "requested" && approval.state !== "approved") {
    return duplicate(approval, "already_resolved");
  }
  return changed(approval, {
    state: "revoked",
    approverId: approval.approverId ?? actorId(revokedBy),
    resolvedAt: at,
  });
}

/** Consumes the exact approved plan once, before its expiry. */
export function consumeApproval(
  approval: ApprovalRequest,
  input: {
    readonly plan: ApprovalPlan;
    readonly planFingerprint: unknown;
    readonly consumedBy: unknown;
    readonly consumedAt: unknown;
  },
): ApprovalTransitionResult {
  const consumedAt = utcTimestamp(input.consumedAt);
  if (!planMatches(approval, input.plan, input.planFingerprint)) {
    return rejected(approval, "fingerprint_mismatch");
  }
  if (approval.state === "consumed") {
    return duplicate(approval, "already_consumed");
  }
  if (approval.state !== "approved") {
    if (approval.state === "expired") {
      return duplicate(approval, "already_expired");
    }
    return rejected(approval, "not_approved");
  }
  if (compareUtcTimestamps(consumedAt, approval.plan.expiresAt) >= 0) {
    return changed(approval, { state: "expired", resolvedAt: consumedAt });
  }
  return changed(approval, {
    state: "consumed",
    consumedBy: actorId(input.consumedBy),
    consumedAt,
  });
}
