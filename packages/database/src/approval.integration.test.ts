import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, inArray } from "drizzle-orm";
import {
  actorId,
  approvalId,
  companyId,
  createApprovalPlan,
  createApprovalRequest,
  digest,
  projectId,
  resolveApproval,
  runId,
  consumeApproval,
  utcTimestamp,
  workItemId,
} from "@openceo/domain";
import {
  LOCAL_DATABASE_OPTIONS,
  aggregateStreams,
  approvalAudits,
  approvalRequests,
  companies,
  createRepositories,
  openDatabase,
  outboxMessages,
  projectScope,
  projects,
  runtimeEvents,
  runs,
  workItems,
} from "./index.ts";

const enabled = process.env["OPENCEO_DATABASE_INTEGRATION"] === "1";
const COMPANY = companyId("company_apr_db01");
const PROJECT = projectId("project_apr_db01");
const WORK_ITEM = workItemId("work_item_apr01");
const RUN = runId("run_apr_db001");
const APPROVAL = approvalId("approval_apr_db1");
const REQUESTER = actorId("actor_apr_dbreq");
const APPROVER = actorId("actor_apr_dbapp");
const CONSUMER = actorId("actor_apr_dbcon");
const ARGUMENTS = digest(`sha256:${"a".repeat(64)}`);
const PLAN_FINGERPRINT = digest(`sha256:${"b".repeat(64)}`);
const EVENT_IDS = ["event_apr_dbreq", "event_apr_dbres"];

function requestedApproval() {
  const plan = createApprovalPlan({
    companyId: COMPANY,
    projectId: PROJECT,
    runId: RUN,
    operation: "release.publish",
    target: "production/site",
    argumentsFingerprint: ARGUMENTS,
    artifactDigest: null,
    maximumCost: null,
    expiresAt: "2026-08-14T01:00:00.000Z",
  });
  return createApprovalRequest({
    approvalId: APPROVAL,
    plan,
    planFingerprint: PLAN_FINGERPRINT,
    requesterId: REQUESTER,
    requestedAt: "2026-08-14T00:00:00.000Z",
  });
}

function requestedEvent(approval: ReturnType<typeof requestedApproval>) {
  return {
    eventId: EVENT_IDS[0]!,
    eventType: "approval.requested" as const,
    approvalId: approval.approvalId,
    companyId: COMPANY,
    projectId: PROJECT,
    runId: RUN,
    operation: approval.plan.operation,
    argumentsFingerprint: approval.plan.argumentsFingerprint,
    expiresAt: approval.plan.expiresAt,
    maximumCost: approval.plan.maximumCost,
    correlationId: "correlation_apr_db",
    causationId: "command_apr_db",
    traceId: "00000000000000000000000000000001",
    occurredAt: utcTimestamp("2026-08-14T00:00:00.000Z"),
    recordedAt: utcTimestamp("2026-08-14T00:00:00.000Z"),
    source: "control-api" as const,
  };
}

function resolvedEvent(
  approval: ReturnType<typeof requestedApproval>,
  resolvedBy: ReturnType<typeof actorId>,
) {
  return {
    eventId: EVENT_IDS[1]!,
    eventType: "approval.resolved" as const,
    approvalId: approval.approvalId,
    companyId: COMPANY,
    projectId: PROJECT,
    runId: RUN,
    resolution: "approved" as const,
    resolvedBy,
    argumentsFingerprint: approval.plan.argumentsFingerprint,
    correlationId: "correlation_apr_db",
    causationId: "command_apr_db",
    traceId: "00000000000000000000000000000001",
    occurredAt: utcTimestamp("2026-08-14T00:10:00.000Z"),
    recordedAt: utcTimestamp("2026-08-14T00:10:00.000Z"),
    source: "control-api" as const,
  };
}

test(
  "APR-001 PostgreSQL commit is conditional and single-use under concurrency",
  {
    skip: enabled
      ? false
      : "set OPENCEO_DATABASE_INTEGRATION=1 to run PostgreSQL tests",
    concurrency: false,
  },
  async () => {
    const handle = openDatabase(
      process.env["DATABASE_URL"] ?? LOCAL_DATABASE_OPTIONS,
    );
    const migrationsFolder = fileURLToPath(
      new URL("../migrations", import.meta.url),
    );
    try {
      await migrate(handle.db, { migrationsFolder });
      const repositories = createRepositories(handle.db);
      await repositories.companies.insert({ companyId: COMPANY });
      await repositories.projects.insert({ companyId: COMPANY }, PROJECT);
      await repositories.workItems.insert(
        projectScope(COMPANY, PROJECT),
        WORK_ITEM,
      );
      await repositories.runs.insert(projectScope(COMPANY, PROJECT), {
        id: RUN,
        workItemId: WORK_ITEM,
      });

      const requested = requestedApproval();
      await repositories.approvals.create({
        approval: requested,
        audit: {
          auditId: "event_apr_db_audit_request",
          companyId: COMPANY,
          approvalId: APPROVAL,
          action: "requested",
          actorId: REQUESTER,
          planFingerprint: PLAN_FINGERPRINT,
          occurredAt: requested.requestedAt,
          reason: null,
        },
        event: requestedEvent(requested),
      });

      const approved = resolveApproval(requested, {
        plan: requested.plan,
        planFingerprint: PLAN_FINGERPRINT,
        decision: "approved",
        approverId: APPROVER,
        resolvedAt: "2026-08-14T00:10:00.000Z",
      });
      assert.equal(approved.kind, "changed");
      assert.equal(
        await repositories.approvals.commit({
          expected: requested,
          next: approved.approval,
          audit: {
            auditId: "event_apr_db_audit_approve",
            companyId: COMPANY,
            approvalId: APPROVAL,
            action: "approved",
            actorId: APPROVER,
            planFingerprint: PLAN_FINGERPRINT,
            occurredAt: utcTimestamp("2026-08-14T00:10:00.000Z"),
            reason: null,
          },
          event: resolvedEvent(requested, APPROVER),
        }),
        true,
      );

      const attempts = await Promise.all(
        [1, 2].map(async (index) => {
          const current = await repositories.approvals.find({
            companyId: COMPANY,
            approvalId: APPROVAL,
          });
          assert.ok(current);
          const transition = consumeApproval(current, {
            plan: current.plan,
            planFingerprint: PLAN_FINGERPRINT,
            consumedBy: CONSUMER,
            consumedAt: `2026-08-14T00:20:0${index}.000Z`,
          });
          if (transition.kind !== "changed") {
            assert.equal(transition.kind, "duplicate");
            await repositories.approvals.recordAudit({
              auditId: `event_apr_db_audit_duplicate_${index}`,
              companyId: COMPANY,
              approvalId: APPROVAL,
              action: "duplicate",
              actorId: CONSUMER,
              planFingerprint: PLAN_FINGERPRINT,
              occurredAt: utcTimestamp(`2026-08-14T00:20:1${index}.000Z`),
              reason: transition.reason,
            });
            return false;
          }
          const committed = await repositories.approvals.commit({
            expected: current,
            next: transition.approval,
            audit: {
              auditId: `event_apr_db_audit_consume_${index}`,
              companyId: COMPANY,
              approvalId: APPROVAL,
              action: "consumed",
              actorId: CONSUMER,
              planFingerprint: PLAN_FINGERPRINT,
              occurredAt: utcTimestamp(`2026-08-14T00:20:0${index}.000Z`),
              reason: null,
            },
            event: null,
          });
          if (!committed) {
            const afterRace = await repositories.approvals.find({
              companyId: COMPANY,
              approvalId: APPROVAL,
            });
            assert.ok(afterRace);
            await repositories.approvals.recordAudit({
              auditId: `event_apr_db_audit_duplicate_${index}`,
              companyId: COMPANY,
              approvalId: APPROVAL,
              action: "duplicate",
              actorId: CONSUMER,
              planFingerprint: PLAN_FINGERPRINT,
              occurredAt: utcTimestamp(`2026-08-14T00:20:1${index}.000Z`),
              reason: "already_consumed",
            });
          }
          return committed;
        }),
      );
      assert.deepEqual(attempts.sort(), [false, true]);
      assert.equal(
        (
          await repositories.approvals.find({
            companyId: COMPANY,
            approvalId: APPROVAL,
          })
        )?.state,
        "consumed",
      );
      const audit = await repositories.approvals.listAudit({
        companyId: COMPANY,
        approvalId: APPROVAL,
      });
      assert.equal(
        audit.filter((entry) => entry.action === "consumed").length,
        1,
      );
      assert.equal(
        audit.filter((entry) => entry.action === "duplicate").length,
        1,
      );
      const events = await repositories.events.replay({
        aggregateType: "run",
        aggregateId: RUN,
      });
      assert.deepEqual(
        events.map((event) => event.eventType),
        ["approval.requested", "approval.resolved"],
      );
    } finally {
      await handle.db
        .delete(approvalAudits)
        .where(eq(approvalAudits.companyId, COMPANY));
      await handle.db
        .delete(approvalRequests)
        .where(eq(approvalRequests.companyId, COMPANY));
      await handle.db
        .delete(outboxMessages)
        .where(inArray(outboxMessages.eventId, EVENT_IDS));
      await handle.db
        .delete(runtimeEvents)
        .where(inArray(runtimeEvents.eventId, EVENT_IDS));
      await handle.db
        .delete(aggregateStreams)
        .where(eq(aggregateStreams.aggregateId, RUN));
      await handle.db.delete(runs).where(eq(runs.id, RUN));
      await handle.db.delete(workItems).where(eq(workItems.id, WORK_ITEM));
      await handle.db.delete(projects).where(eq(projects.id, PROJECT));
      await handle.db.delete(companies).where(eq(companies.id, COMPANY));
      await handle.close();
    }
  },
);
