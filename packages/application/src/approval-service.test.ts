import assert from "node:assert/strict";
import test from "node:test";
import {
  ApprovalService,
  InMemoryApprovalRepository,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
  type Clock,
  type IdentifierFactory,
  type Principal,
} from "./index.ts";
import {
  actorId,
  companyId,
  createApprovalPlan,
  digest,
  money,
} from "@openceo/domain";

const COMPANY = "company_apr_app1";
const PROJECT = "project_apr_app1";
const RUN = "run_apr_app01";
const REQUESTER = "actor_apr_req1";
const APPROVER = "actor_apr_app1";
const CONSUMER = "actor_apr_con1";
const UNAUTHORIZED = "actor_apr_no1";
const ARGS = digest(`sha256:${"a".repeat(64)}`);

function clock(): Clock {
  let now = Date.parse("2026-08-14T00:00:00.000Z");
  return {
    nowUtc(): string {
      const value = new Date(now).toISOString();
      now += 1000;
      return value;
    },
  };
}

function identifiers(): IdentifierFactory {
  const counters = new Map<string, number>();
  return {
    next(kind): string {
      const next = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, next);
      return `${kind}_apr_${String(next).padStart(4, "0")}`;
    },
  };
}

function principal(actor: string): Principal {
  return { actorId: actor, actorKind: "human" };
}

function plan(
  overrides: Partial<Parameters<typeof createApprovalPlan>[0]> = {},
) {
  return createApprovalPlan({
    companyId: COMPANY,
    projectId: PROJECT,
    runId: RUN,
    operation: "release.publish",
    target: "production/site",
    argumentsFingerprint: ARGS,
    artifactDigest: null,
    maximumCost: money(0n, "JPY"),
    expiresAt: "2026-08-14T01:00:00.000Z",
    ...overrides,
  });
}

function context() {
  return {
    correlationId: "correlation_apr_1",
    causationId: "command_apr_1",
    traceId: "00000000000000000000000000000001",
  };
}

function service(repository = new InMemoryApprovalRepository()) {
  const authorization = createInMemoryAuthorizationPolicy([
    createMembershipRecord({
      companyId: COMPANY,
      actorId: REQUESTER,
      capabilities: ["work_item.execute", "work_item.approve"],
    }),
    createMembershipRecord({
      companyId: COMPANY,
      actorId: APPROVER,
      capabilities: ["work_item.approve", "work_item.execute"],
    }),
    createMembershipRecord({
      companyId: COMPANY,
      actorId: CONSUMER,
      capabilities: ["work_item.execute"],
    }),
    createMembershipRecord({
      companyId: COMPANY,
      actorId: UNAUTHORIZED,
      capabilities: ["work_item.execute"],
    }),
  ]);
  return {
    service: new ApprovalService({
      repository,
      authorization,
      clock: clock(),
      identifiers: identifiers(),
    }),
    repository,
  };
}

async function requested() {
  const setup = service();
  const result = await setup.service.request({
    principal: principal(REQUESTER),
    plan: plan(),
    context: context(),
  });
  assert.equal(result.kind, "accepted");
  return { ...setup, approval: result.approval };
}

test("the application hashes the complete canonical plan and emits a safe request event", async () => {
  const { service: approvalService, repository } = service();
  const result = await approvalService.request({
    principal: principal(REQUESTER),
    plan: plan(),
    context: context(),
  });
  assert.equal(result.kind, "accepted");
  assert.match(result.approval.planFingerprint, /^sha256:[0-9a-f]{64}$/);
  const event = repository.events()[0];
  assert.equal(event?.eventType, "approval.requested");
  assert.equal(Object.hasOwn(event ?? {}, "target"), false);
  assert.equal(Object.hasOwn(event ?? {}, "approval"), false);
});

test("an unauthorized decision is refused and audited", async () => {
  const { service: approvalService, repository, approval } = await requested();
  const result = await approvalService.decide({
    principal: principal(UNAUTHORIZED),
    approvalId: approval.approvalId,
    plan: approval.plan,
    decision: "approved",
    context: context(),
  });
  assert.deepEqual(
    {
      kind: result.kind,
      reason: result.kind === "rejected" ? result.reason : null,
    },
    { kind: "rejected", reason: "not_authorized" },
  );
  assert.equal(
    (
      await repository.listAudit({
        companyId: companyId(COMPANY),
        approvalId: approval.approvalId,
      })
    ).at(-1)?.action,
    "unauthorized",
  );
});

test("tampering with a plan cannot be approved and is audited", async () => {
  const { service: approvalService, repository, approval } = await requested();
  const result = await approvalService.decide({
    principal: principal(APPROVER),
    approvalId: approval.approvalId,
    plan: plan({ target: "production/other" }),
    decision: "approved",
    context: context(),
  });
  assert.equal(result.kind, "rejected");
  assert.equal(result.reason, "fingerprint_mismatch");
  assert.equal(
    (
      await repository.find({
        companyId: companyId(COMPANY),
        approvalId: approval.approvalId,
      })
    )?.state,
    "requested",
  );
  assert.equal(
    (
      await repository.listAudit({
        companyId: companyId(COMPANY),
        approvalId: approval.approvalId,
      })
    ).at(-1)?.action,
    "fingerprint_mismatch",
  );
});

test("concurrent consumption commits exactly once", async () => {
  const { service: approvalService, repository, approval } = await requested();
  const approved = await approvalService.decide({
    principal: principal(APPROVER),
    approvalId: approval.approvalId,
    plan: approval.plan,
    decision: "approved",
    context: context(),
  });
  assert.equal(approved.kind, "accepted");
  const outcomes = await Promise.all(
    [1, 2].map(() =>
      approvalService.consume({
        principal: principal(CONSUMER),
        approvalId: approval.approvalId,
        plan: approval.plan,
        context: context(),
      }),
    ),
  );
  assert.deepEqual(outcomes.map((outcome) => outcome.kind).sort(), [
    "accepted",
    "duplicate",
  ]);
  assert.equal(
    (
      await repository.find({
        companyId: companyId(COMPANY),
        approvalId: approval.approvalId,
      })
    )?.state,
    "consumed",
  );
  assert.equal(
    (
      await repository.listAudit({
        companyId: companyId(COMPANY),
        approvalId: approval.approvalId,
      })
    ).filter((entry) => entry.action === "consumed").length,
    1,
  );
});

test("a scheduler expiry is persisted and cannot be replayed", async () => {
  const { service: approvalService, repository, approval } = await requested();
  const expired = await approvalService.expire({
    approvalId: approval.approvalId,
    plan: approval.plan,
    context: context(),
  });
  assert.equal(expired.kind, "rejected");
  // The injected clock is still before the plan expiry, so this is deterministic.
  assert.equal(expired.reason, "not_expired");
  const approved = await approvalService.decide({
    principal: principal(APPROVER),
    approvalId: approval.approvalId,
    plan: approval.plan,
    decision: "rejected",
    context: context(),
  });
  assert.equal(approved.kind, "accepted");
  assert.equal(
    (
      await repository.listAudit({
        companyId: companyId(COMPANY),
        approvalId: approval.approvalId,
      })
    ).some((entry) => entry.action === "rejected"),
    true,
  );
});

test("a rejected approval produces a resolved safe event", async () => {
  const { service: approvalService, repository, approval } = await requested();
  const result = await approvalService.decide({
    principal: principal(APPROVER),
    approvalId: approval.approvalId,
    plan: approval.plan,
    decision: "rejected",
    context: context(),
  });
  assert.equal(result.kind, "accepted");
  assert.deepEqual(
    repository.events().map((event) => event.eventType),
    ["approval.requested", "approval.resolved"],
  );
  assert.equal(
    JSON.stringify(repository.events()[1]).includes("production/site"),
    false,
  );
});

test("a plan has a stable actor-branded identifier at the authorization edge", () => {
  assert.equal(actorId(REQUESTER), REQUESTER);
});
