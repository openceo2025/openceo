import { and, asc, eq } from "drizzle-orm";
import {
  actorId,
  approvalId,
  companyId,
  createApprovalPlan,
  createApprovalRequest,
  digest,
  utcTimestamp,
  type ApprovalAuditEntry,
  type ApprovalEventDraft,
  type ApprovalRepository,
  type ApprovalRequest,
  type ProjectId,
  type RunId,
  type WorkItemId,
} from "@openceo/domain";
import type { Database, DatabaseExecutor } from "./connection.ts";
import {
  createDurableRepositories,
  type RuntimeEventDraft,
  type ConsumerRepository,
  type IdempotencyRepository,
  type OutboxRepository,
  type RuntimeEventRepository,
} from "./event-repositories.ts";
import {
  approvalAudits,
  approvalRequests,
  companies,
  membershipCapabilities,
  memberships,
  projects,
  runs,
  workItems,
} from "./schema.ts";
import type {
  ApprovalAuditRow,
  ApprovalRequestRow,
  CompanyRow,
  MembershipCapabilityRow,
  MembershipRow,
  NewCompany,
  NewMembership,
  NewMembershipCapability,
  NewRun,
  ProjectRow,
  RunRow,
  WorkItemRow,
} from "./schema.ts";
import type { CompanyScope, MembershipScope, ProjectScope } from "./scope.ts";

export type { ApprovalRepository } from "@openceo/domain";

async function first<T>(rows: Promise<readonly T[]>): Promise<T | null> {
  const [row] = await rows;
  return row ?? null;
}

function approvalFromRow(row: ApprovalRequestRow): ApprovalRequest {
  const plan = createApprovalPlan({
    companyId: row.companyId,
    projectId: row.projectId,
    runId: row.runId,
    operation: row.operation,
    target: row.target,
    argumentsFingerprint: row.argumentsFingerprint,
    artifactDigest: row.artifactDigest,
    maximumCost:
      row.maximumCostMinorUnits === null
        ? null
        : {
            minorUnits: BigInt(row.maximumCostMinorUnits),
            currency: row.maximumCostCurrency,
          },
    expiresAt: row.expiresAt.toISOString(),
  });
  const requested = createApprovalRequest({
    approvalId: row.id,
    plan,
    planFingerprint: row.planFingerprint,
    requesterId: row.requesterId,
    requestedAt: row.requestedAt.toISOString(),
  });
  return Object.freeze({
    ...requested,
    state: row.state,
    approverId: row.approverId === null ? null : actorId(row.approverId),
    resolvedAt:
      row.resolvedAt === null
        ? null
        : utcTimestamp(row.resolvedAt.toISOString()),
    consumedBy: row.consumedBy === null ? null : actorId(row.consumedBy),
    consumedAt:
      row.consumedAt === null
        ? null
        : utcTimestamp(row.consumedAt.toISOString()),
  });
}

function approvalRow(approval: ApprovalRequest) {
  const maximumCost = approval.plan.maximumCost;
  return {
    id: approval.approvalId,
    companyId: approval.plan.companyId,
    projectId: approval.plan.projectId,
    runId: approval.plan.runId,
    operation: approval.plan.operation,
    target: approval.plan.target,
    argumentsFingerprint: approval.plan.argumentsFingerprint,
    artifactDigest: approval.plan.artifactDigest,
    maximumCostMinorUnits:
      maximumCost === null ? null : maximumCost.minorUnits.toString(10),
    maximumCostCurrency: maximumCost === null ? null : maximumCost.currency,
    expiresAt: new Date(approval.plan.expiresAt),
    planFingerprint: approval.planFingerprint,
    requesterId: approval.requesterId,
    requestedAt: new Date(approval.requestedAt),
    state: approval.state,
    approverId: approval.approverId,
    resolvedAt:
      approval.resolvedAt === null ? null : new Date(approval.resolvedAt),
    consumedBy: approval.consumedBy,
    consumedAt:
      approval.consumedAt === null ? null : new Date(approval.consumedAt),
    updatedAt: new Date(),
  };
}

function approvalUpdateRow(approval: ApprovalRequest) {
  const row = approvalRow(approval);
  return {
    projectId: row.projectId,
    runId: row.runId,
    operation: row.operation,
    target: row.target,
    argumentsFingerprint: row.argumentsFingerprint,
    artifactDigest: row.artifactDigest,
    maximumCostMinorUnits: row.maximumCostMinorUnits,
    maximumCostCurrency: row.maximumCostCurrency,
    expiresAt: row.expiresAt,
    planFingerprint: row.planFingerprint,
    requesterId: row.requesterId,
    requestedAt: row.requestedAt,
    state: row.state,
    approverId: row.approverId,
    resolvedAt: row.resolvedAt,
    consumedBy: row.consumedBy,
    consumedAt: row.consumedAt,
    updatedAt: row.updatedAt,
  };
}

function auditRow(entry: ApprovalAuditEntry) {
  return {
    id: entry.auditId,
    companyId: entry.companyId,
    approvalId: entry.approvalId,
    action: entry.action,
    actorId: entry.actorId,
    planFingerprint: entry.planFingerprint,
    occurredAt: new Date(entry.occurredAt),
    reason: entry.reason,
  };
}

function runtimeEventDraft(event: ApprovalEventDraft): RuntimeEventDraft {
  const payload =
    event.eventType === "approval.requested"
      ? {
          approvalId: event.approvalId,
          operation: event.operation,
          argumentsFingerprint: event.argumentsFingerprint,
          expiresAt: event.expiresAt,
          maximumCost:
            event.maximumCost === null
              ? null
              : {
                  minorUnits: event.maximumCost.minorUnits.toString(10),
                  currency: event.maximumCost.currency,
                },
        }
      : {
          approvalId: event.approvalId,
          resolution: event.resolution,
          resolvedBy: event.resolvedBy,
          argumentsFingerprint: event.argumentsFingerprint,
        };
  return {
    schemaVersion: 1,
    eventId: event.eventId,
    eventType: event.eventType,
    aggregateType: "run",
    aggregateId: event.runId,
    occurredAt: event.occurredAt,
    recordedAt: event.recordedAt,
    correlationId: event.correlationId,
    causationId: event.causationId,
    traceId: event.traceId,
    source: event.source,
    visibility: "user",
    payload,
  };
}

function auditFromRow(row: ApprovalAuditRow): ApprovalAuditEntry {
  return {
    auditId: row.id,
    companyId: companyId(row.companyId),
    approvalId: approvalId(row.approvalId),
    action: row.action,
    actorId: row.actorId === null ? null : actorId(row.actorId),
    planFingerprint: digest(row.planFingerprint),
    occurredAt: utcTimestamp(row.occurredAt.toISOString()),
    reason:
      row.reason === null ? null : (row.reason as ApprovalAuditEntry["reason"]),
  };
}

function createApprovalRepository(
  storage: DatabaseExecutor,
): ApprovalRepository {
  const inTransaction = <T>(
    callback: (transaction: DatabaseExecutor) => Promise<T>,
  ): Promise<T> => storage.transaction((transaction) => callback(transaction));
  return {
    find: async (scope) => {
      const rows = await storage
        .select()
        .from(approvalRequests)
        .where(
          and(
            eq(approvalRequests.companyId, scope.companyId),
            eq(approvalRequests.id, scope.approvalId),
          ),
        )
        .limit(1);
      const row = rows[0];
      return row === undefined ? null : approvalFromRow(row);
    },
    create: (input) =>
      inTransaction(async (transaction) => {
        await transaction
          .insert(approvalRequests)
          .values(approvalRow(input.approval));
        await transaction.insert(approvalAudits).values(auditRow(input.audit));
        await createDurableRepositories(transaction).events.append(
          runtimeEventDraft(input.event),
        );
        return input.approval;
      }),
    commit: (input) =>
      inTransaction(async (transaction) => {
        const updated = await transaction
          .update(approvalRequests)
          .set(approvalUpdateRow(input.next))
          .where(
            and(
              eq(approvalRequests.id, input.expected.approvalId),
              eq(approvalRequests.companyId, input.expected.plan.companyId),
              eq(approvalRequests.state, input.expected.state),
              eq(
                approvalRequests.planFingerprint,
                input.expected.planFingerprint,
              ),
            ),
          )
          .returning({ id: approvalRequests.id });
        if (updated.length === 0) {
          return false;
        }
        await transaction.insert(approvalAudits).values(auditRow(input.audit));
        if (input.event !== null) {
          await createDurableRepositories(transaction).events.append(
            runtimeEventDraft(input.event),
          );
        }
        return true;
      }),
    recordAudit: async (entry) => {
      await storage.insert(approvalAudits).values(auditRow(entry));
    },
    listAudit: async (scope) => {
      const rows = await storage
        .select()
        .from(approvalAudits)
        .where(
          and(
            eq(approvalAudits.companyId, scope.companyId),
            eq(approvalAudits.approvalId, scope.approvalId),
          ),
        )
        .orderBy(asc(approvalAudits.occurredAt), asc(approvalAudits.id));
      return rows.map(auditFromRow);
    },
  };
}

export interface CompanyRepository {
  find(scope: CompanyScope): Promise<CompanyRow | null>;
  insert(
    scope: CompanyScope,
    input?: Omit<NewCompany, "id">,
  ): Promise<CompanyRow>;
}

export interface MembershipRepository {
  find(scope: MembershipScope): Promise<MembershipRow | null>;
  listCapabilities(scope: MembershipScope): Promise<MembershipCapabilityRow[]>;
  insert(
    scope: MembershipScope,
    input?: Omit<NewMembership, "companyId" | "actorId">,
  ): Promise<MembershipRow>;
  grant(
    scope: MembershipScope,
    input: Omit<NewMembershipCapability, "companyId" | "actorId">,
  ): Promise<MembershipCapabilityRow>;
}

export interface ProjectRepository {
  find(scope: ProjectScope): Promise<ProjectRow | null>;
  list(scope: CompanyScope): Promise<ProjectRow[]>;
  insert(scope: CompanyScope, projectId: ProjectId): Promise<ProjectRow>;
}

export interface WorkItemRepository {
  find(
    scope: ProjectScope,
    workItemId: WorkItemId,
  ): Promise<WorkItemRow | null>;
  insert(scope: ProjectScope, workItemId: WorkItemId): Promise<WorkItemRow>;
}

export interface RunRepository {
  find(scope: ProjectScope, runId: RunId): Promise<RunRow | null>;
  insert(
    scope: ProjectScope,
    input: Omit<NewRun, "companyId" | "projectId">,
  ): Promise<RunRow>;
}

export interface Repositories {
  readonly companies: CompanyRepository;
  readonly memberships: MembershipRepository;
  readonly projects: ProjectRepository;
  readonly workItems: WorkItemRepository;
  readonly runs: RunRepository;
  readonly approvals: ApprovalRepository;
  readonly events: RuntimeEventRepository;
  readonly outbox: OutboxRepository;
  readonly consumers: ConsumerRepository;
  readonly idempotency: IdempotencyRepository;
}

function returned<T>(rows: readonly T[], entity: string): T {
  const [row] = rows;
  if (row === undefined) {
    throw new Error(`${entity} insert returned no row`);
  }
  return row;
}

export function createRepositories(db: DatabaseExecutor): Repositories {
  const durable = createDurableRepositories(db);
  return {
    companies: {
      find: (scope) =>
        first(
          db
            .select()
            .from(companies)
            .where(eq(companies.id, scope.companyId))
            .limit(1),
        ),
      insert: async (scope, input = {}) => {
        const rows = await db
          .insert(companies)
          .values({
            ...input,
            id: scope.companyId,
          })
          .returning();
        return returned(rows, "company");
      },
    },
    memberships: {
      find: (scope) =>
        first(
          db
            .select()
            .from(memberships)
            .where(
              and(
                eq(memberships.companyId, scope.companyId),
                eq(memberships.actorId, scope.actorId),
              ),
            )
            .limit(1),
        ),
      listCapabilities: (scope) =>
        db
          .select()
          .from(membershipCapabilities)
          .where(
            and(
              eq(membershipCapabilities.companyId, scope.companyId),
              eq(membershipCapabilities.actorId, scope.actorId),
            ),
          ),
      insert: async (scope, input = {}) => {
        const rows = await db
          .insert(memberships)
          .values({
            ...input,
            companyId: scope.companyId,
            actorId: scope.actorId,
          })
          .returning();
        return returned(rows, "membership");
      },
      grant: async (scope, input) => {
        const rows = await db
          .insert(membershipCapabilities)
          .values({
            ...input,
            companyId: scope.companyId,
            actorId: scope.actorId,
          })
          .returning();
        return returned(rows, "membership capability");
      },
    },
    projects: {
      find: (scope) =>
        first(
          db
            .select()
            .from(projects)
            .where(
              and(
                eq(projects.companyId, scope.companyId),
                eq(projects.id, scope.projectId),
              ),
            )
            .limit(1),
        ),
      list: (scope) =>
        db
          .select()
          .from(projects)
          .where(eq(projects.companyId, scope.companyId)),
      insert: async (scope, projectId) => {
        const rows = await db
          .insert(projects)
          .values({ id: projectId, companyId: scope.companyId })
          .returning();
        return returned(rows, "project");
      },
    },
    workItems: {
      find: (scope, workItemId) =>
        first(
          db
            .select()
            .from(workItems)
            .where(
              and(
                eq(workItems.companyId, scope.companyId),
                eq(workItems.projectId, scope.projectId),
                eq(workItems.id, workItemId),
              ),
            )
            .limit(1),
        ),
      insert: async (scope, workItemId) => {
        const rows = await db
          .insert(workItems)
          .values({
            id: workItemId,
            companyId: scope.companyId,
            projectId: scope.projectId,
          })
          .returning();
        return returned(rows, "work item");
      },
    },
    runs: {
      find: (scope, runId) =>
        first(
          db
            .select()
            .from(runs)
            .where(
              and(
                eq(runs.companyId, scope.companyId),
                eq(runs.projectId, scope.projectId),
                eq(runs.id, runId),
              ),
            )
            .limit(1),
        ),
      insert: async (scope, input) => {
        const rows = await db
          .insert(runs)
          .values({
            ...input,
            companyId: scope.companyId,
            projectId: scope.projectId,
          })
          .returning();
        return returned(rows, "run");
      },
    },
    approvals: createApprovalRepository(db),
    ...durable,
  };
}

/**
 * Binds all repositories to one PostgreSQL transaction. Business updates made
 * through the callback and `events.append` therefore commit or roll back
 * together, while callers still get the same repository surface.
 */
export function withDatabaseTransaction<T>(
  db: Database,
  callback: (repositories: Repositories) => Promise<T>,
): Promise<T> {
  return db.transaction((transaction) =>
    callback(createRepositories(transaction)),
  );
}
