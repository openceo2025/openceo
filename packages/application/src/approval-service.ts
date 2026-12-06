import {
  approvalId,
  consumeApproval,
  createApprovalPlan,
  createApprovalRequest,
  expireApproval,
  resolveApproval,
  revokeApproval,
  type ApprovalAuditAction,
  type ApprovalAuditEntry,
  type ApprovalDecision,
  type ApprovalEventDraft,
  type ApprovalFailure,
  type ApprovalPlan,
  type ApprovalRepository,
  type ApprovalRequest,
  type ApprovalTransitionResult,
  actorId,
  companyId,
  utcTimestamp,
} from "@openceo/domain";
import type {
  AuthorizationPolicy,
  Capability,
  Principal,
} from "./authorization.ts";
import type { Clock } from "./ports/clock.ts";
import type { IdentifierFactory } from "./ports/identifiers.ts";
import { approvalPlanFingerprint } from "./approval-fingerprint.ts";

export interface ApprovalEventContext {
  readonly correlationId: string;
  readonly causationId: string;
  readonly traceId: string;
  readonly source?: "control-api" | "workflow-worker" | "system";
}

export interface ApprovalServiceOptions {
  readonly repository: ApprovalRepository;
  readonly authorization: AuthorizationPolicy;
  readonly clock: Clock;
  readonly identifiers: IdentifierFactory;
}

export type ApprovalServiceResult =
  | { readonly kind: "accepted"; readonly approval: ApprovalRequest }
  | { readonly kind: "duplicate"; readonly approval: ApprovalRequest }
  | {
      readonly kind: "rejected";
      readonly approval: ApprovalRequest | null;
      readonly reason:
        ApprovalFailure | "not_authorized" | "not_found" | "concurrent_update";
    };

export interface ApprovalRequestCommand {
  readonly principal: Principal;
  readonly plan: ApprovalPlan;
  readonly context: ApprovalEventContext;
}

export interface ApprovalDecisionCommand {
  readonly principal: Principal;
  readonly approvalId: string;
  readonly plan: ApprovalPlan;
  readonly decision: ApprovalDecision;
  readonly context: ApprovalEventContext;
}

export interface ApprovalConsumeCommand {
  readonly principal: Principal;
  readonly approvalId: string;
  readonly plan: ApprovalPlan;
  readonly context: ApprovalEventContext;
}

export interface ApprovalRevokeCommand {
  readonly principal: Principal;
  readonly approvalId: string;
  readonly plan: ApprovalPlan;
  readonly context: ApprovalEventContext;
}

function resourceFor(plan: ApprovalPlan) {
  return {
    kind: "run" as const,
    companyId: plan.companyId,
    projectId: plan.projectId,
    resourceId: plan.runId,
  };
}

function eventContext(
  context: ApprovalEventContext,
  identifiers: IdentifierFactory,
  clock: Clock,
): Omit<
  Extract<ApprovalEventDraft, { eventType: "approval.resolved" }>,
  | "eventType"
  | "approvalId"
  | "companyId"
  | "projectId"
  | "runId"
  | "resolution"
  | "resolvedBy"
  | "argumentsFingerprint"
> {
  const occurredAt = utcTimestamp(clock.nowUtc());
  return {
    eventId: identifiers.next("event"),
    correlationId: context.correlationId,
    causationId: context.causationId,
    traceId: context.traceId,
    occurredAt,
    recordedAt: occurredAt,
    source: context.source ?? "control-api",
  };
}

function resolvedEvent(
  approval: ApprovalRequest,
  result: ApprovalRequest,
  context: ApprovalEventContext,
  identifiers: IdentifierFactory,
  clock: Clock,
): ApprovalEventDraft {
  const resolution = result.state;
  if (
    resolution !== "approved" &&
    resolution !== "rejected" &&
    resolution !== "expired" &&
    resolution !== "revoked"
  ) {
    throw new Error("Only an approval resolution can produce a resolved event");
  }
  return {
    ...eventContext(context, identifiers, clock),
    eventType: "approval.resolved",
    approvalId: approval.approvalId,
    companyId: approval.plan.companyId,
    projectId: approval.plan.projectId,
    runId: approval.plan.runId,
    resolution,
    resolvedBy: result.approverId,
    argumentsFingerprint: result.plan.argumentsFingerprint,
  };
}

function requestedEvent(
  approval: ApprovalRequest,
  context: ApprovalEventContext,
  identifiers: IdentifierFactory,
  clock: Clock,
): ApprovalEventDraft {
  const occurredAt = utcTimestamp(clock.nowUtc());
  return {
    eventId: identifiers.next("event"),
    eventType: "approval.requested",
    approvalId: approval.approvalId,
    companyId: approval.plan.companyId,
    projectId: approval.plan.projectId,
    runId: approval.plan.runId,
    operation: approval.plan.operation,
    argumentsFingerprint: approval.plan.argumentsFingerprint,
    expiresAt: approval.plan.expiresAt,
    maximumCost: approval.plan.maximumCost,
    correlationId: context.correlationId,
    causationId: context.causationId,
    traceId: context.traceId,
    occurredAt,
    recordedAt: occurredAt,
    source: context.source ?? "control-api",
  };
}

function audit(
  approval: ApprovalRequest,
  action: ApprovalAuditAction,
  actor: string | null,
  at: string,
  reason: ApprovalAuditEntry["reason"],
  identifiers: IdentifierFactory,
  fingerprint: ApprovalRequest["planFingerprint"],
): ApprovalAuditEntry {
  return {
    auditId: identifiers.next("event"),
    companyId: approval.plan.companyId,
    approvalId: approval.approvalId,
    action,
    actorId: actor === null ? null : actorId(actor),
    planFingerprint: fingerprint,
    occurredAt: utcTimestamp(at),
    reason,
  };
}

function actionFor(result: ApprovalTransitionResult): {
  readonly action: ApprovalAuditAction;
  readonly reason: ApprovalAuditEntry["reason"];
} {
  if (result.kind === "changed") {
    return { action: result.approval.state, reason: null };
  }
  return {
    action:
      result.reason === "fingerprint_mismatch"
        ? "fingerprint_mismatch"
        : "duplicate",
    reason: result.reason,
  };
}

export class ApprovalService {
  readonly #repository: ApprovalRepository;
  readonly #authorization: AuthorizationPolicy;
  readonly #clock: Clock;
  readonly #identifiers: IdentifierFactory;

  constructor(options: ApprovalServiceOptions) {
    this.#repository = options.repository;
    this.#authorization = options.authorization;
    this.#clock = options.clock;
    this.#identifiers = options.identifiers;
  }

  async request(input: ApprovalRequestCommand): Promise<ApprovalServiceResult> {
    const plan = createApprovalPlan(input.plan);
    const decision = await this.#authorization.authorize({
      principal: input.principal,
      capability: "work_item.execute" satisfies Capability,
      resource: resourceFor(plan),
    });
    if (!decision.allowed) {
      return {
        kind: "rejected",
        approval: null,
        reason: "not_authorized",
      };
    }
    const requestedAt = utcTimestamp(this.#clock.nowUtc());
    const approval = createApprovalRequest({
      approvalId: this.#identifiers.next("approval"),
      plan,
      planFingerprint: approvalPlanFingerprint(plan),
      requesterId: input.principal.actorId,
      requestedAt,
    });
    const created = await this.#repository.create({
      approval,
      audit: audit(
        approval,
        "requested",
        input.principal.actorId,
        requestedAt,
        null,
        this.#identifiers,
        approval.planFingerprint,
      ),
      event: requestedEvent(
        approval,
        input.context,
        this.#identifiers,
        this.#clock,
      ),
    });
    return { kind: "accepted", approval: created };
  }

  async decide(input: ApprovalDecisionCommand): Promise<ApprovalServiceResult> {
    return this.#transitionWithAuthorization(
      input.principal,
      input.approvalId,
      input.plan,
      "work_item.approve",
      input.context,
      (current, plan, fingerprint, at) =>
        resolveApproval(current, {
          plan,
          planFingerprint: fingerprint,
          decision: input.decision,
          approverId: input.principal.actorId,
          resolvedAt: at,
        }),
    );
  }

  async consume(input: ApprovalConsumeCommand): Promise<ApprovalServiceResult> {
    return this.#transitionWithAuthorization(
      input.principal,
      input.approvalId,
      input.plan,
      "work_item.execute",
      input.context,
      (current, plan, fingerprint, at) =>
        consumeApproval(current, {
          plan,
          planFingerprint: fingerprint,
          consumedBy: input.principal.actorId,
          consumedAt: at,
        }),
    );
  }

  async revoke(input: ApprovalRevokeCommand): Promise<ApprovalServiceResult> {
    return this.#transitionWithAuthorization(
      input.principal,
      input.approvalId,
      input.plan,
      "work_item.approve",
      input.context,
      (current, _plan, _fingerprint, at) =>
        revokeApproval(current, at, input.principal.actorId),
    );
  }

  /** Scheduler-owned expiry; no human capability is treated as a clock. */
  async expire(input: {
    readonly approvalId: string;
    readonly plan: ApprovalPlan;
    readonly context: ApprovalEventContext;
  }): Promise<ApprovalServiceResult> {
    const plan = createApprovalPlan(input.plan);
    const fingerprint = approvalPlanFingerprint(plan);
    const scopedApprovalId = approvalId(input.approvalId);
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const current = await this.#repository.find({
        companyId: companyId(plan.companyId),
        approvalId: scopedApprovalId,
      });
      if (current === null) {
        return { kind: "rejected", approval: null, reason: "not_found" };
      }
      const result = expireApproval(current, this.#clock.nowUtc());
      const outcome = actionFor(result);
      if (result.kind !== "changed") {
        await this.#repository.recordAudit(
          audit(
            current,
            outcome.action,
            null,
            this.#clock.nowUtc(),
            outcome.reason,
            this.#identifiers,
            fingerprint,
          ),
        );
        return result.kind === "duplicate"
          ? { kind: "duplicate", approval: result.approval }
          : {
              kind: "rejected",
              approval: result.approval,
              reason: result.reason,
            };
      }
      const committed = await this.#repository.commit({
        expected: current,
        next: result.approval,
        audit: audit(
          current,
          outcome.action,
          null,
          this.#clock.nowUtc(),
          null,
          this.#identifiers,
          fingerprint,
        ),
        event: resolvedEvent(
          current,
          result.approval,
          { ...input.context, source: input.context.source ?? "system" },
          this.#identifiers,
          this.#clock,
        ),
      });
      if (committed) {
        return { kind: "accepted", approval: result.approval };
      }
    }
    return { kind: "rejected", approval: null, reason: "concurrent_update" };
  }

  async #transitionWithAuthorization(
    principal: Principal,
    approvalIdentifier: string,
    requestedPlan: ApprovalPlan,
    capability: Capability,
    context: ApprovalEventContext,
    transition: (
      current: ApprovalRequest,
      plan: ApprovalPlan,
      fingerprint: ApprovalRequest["planFingerprint"],
      at: string,
    ) => ApprovalTransitionResult,
  ): Promise<ApprovalServiceResult> {
    const plan = createApprovalPlan(requestedPlan);
    const fingerprint = approvalPlanFingerprint(plan);
    const scopedApprovalId = approvalId(approvalIdentifier);

    for (let attempt = 0; attempt < 8; attempt += 1) {
      const current = await this.#repository.find({
        companyId: companyId(plan.companyId),
        approvalId: scopedApprovalId,
      });
      if (current === null) {
        return { kind: "rejected", approval: null, reason: "not_found" };
      }
      const authorization = await this.#authorization.authorize({
        principal,
        capability,
        resource: resourceFor(current.plan),
      });
      if (!authorization.allowed) {
        await this.#repository.recordAudit(
          audit(
            current,
            "unauthorized",
            principal.actorId,
            this.#clock.nowUtc(),
            "not_authorized",
            this.#identifiers,
            fingerprint,
          ),
        );
        return {
          kind: "rejected",
          approval: current,
          reason: "not_authorized",
        };
      }

      const result = transition(
        current,
        plan,
        fingerprint,
        this.#clock.nowUtc(),
      );
      const outcome = actionFor(result);
      if (result.kind !== "changed") {
        await this.#repository.recordAudit(
          audit(
            current,
            outcome.action,
            principal.actorId,
            this.#clock.nowUtc(),
            outcome.reason,
            this.#identifiers,
            fingerprint,
          ),
        );
        return result.kind === "duplicate"
          ? { kind: "duplicate", approval: result.approval }
          : {
              kind: "rejected",
              approval: result.approval,
              reason: result.reason,
            };
      }

      const committed = await this.#repository.commit({
        expected: current,
        next: result.approval,
        audit: audit(
          current,
          outcome.action,
          principal.actorId,
          this.#clock.nowUtc(),
          null,
          this.#identifiers,
          fingerprint,
        ),
        event:
          result.approval.state === "consumed"
            ? null
            : resolvedEvent(
                current,
                result.approval,
                context,
                this.#identifiers,
                this.#clock,
              ),
      });
      if (committed) {
        return { kind: "accepted", approval: result.approval };
      }
    }
    return { kind: "rejected", approval: null, reason: "concurrent_update" };
  }
}

/** Deterministic in-memory store used by offline tests and the local fake. */
export class InMemoryApprovalRepository implements ApprovalRepository {
  readonly #records = new Map<string, ApprovalRequest>();
  readonly #audit = new Map<string, ApprovalAuditEntry[]>();
  readonly #events: ApprovalEventDraft[] = [];

  async find(input: {
    readonly companyId: ReturnType<typeof companyId>;
    readonly approvalId: ReturnType<typeof approvalId>;
  }): Promise<ApprovalRequest | null> {
    return this.#records.get(`${input.companyId}:${input.approvalId}`) ?? null;
  }

  async create(input: {
    readonly approval: ApprovalRequest;
    readonly audit: ApprovalAuditEntry;
    readonly event: ApprovalEventDraft;
  }): Promise<ApprovalRequest> {
    const key = `${input.approval.plan.companyId}:${input.approval.approvalId}`;
    if (this.#records.has(key)) {
      throw new Error("approval identifier already exists");
    }
    this.#records.set(key, input.approval);
    this.#appendAudit(input.audit);
    this.#events.push(input.event);
    return input.approval;
  }

  async commit(input: {
    readonly expected: ApprovalRequest;
    readonly next: ApprovalRequest;
    readonly audit: ApprovalAuditEntry;
    readonly event: ApprovalEventDraft | null;
  }): Promise<boolean> {
    const key = `${input.expected.plan.companyId}:${input.expected.approvalId}`;
    if (this.#records.get(key) !== input.expected) {
      return false;
    }
    this.#records.set(key, input.next);
    this.#appendAudit(input.audit);
    if (input.event !== null) {
      this.#events.push(input.event);
    }
    return true;
  }

  async recordAudit(entry: ApprovalAuditEntry): Promise<void> {
    this.#appendAudit(entry);
  }

  async listAudit(input: {
    readonly companyId: ReturnType<typeof companyId>;
    readonly approvalId: ReturnType<typeof approvalId>;
  }): Promise<readonly ApprovalAuditEntry[]> {
    return Object.freeze([
      ...(this.#audit.get(`${input.companyId}:${input.approvalId}`) ?? []),
    ]);
  }

  events(): readonly ApprovalEventDraft[] {
    return Object.freeze([...this.#events]);
  }

  #appendAudit(entry: ApprovalAuditEntry): void {
    const key = `${entry.companyId}:${entry.approvalId}`;
    const entries = this.#audit.get(key) ?? [];
    entries.push(entry);
    this.#audit.set(key, entries);
  }
}
