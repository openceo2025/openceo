import assert from "node:assert/strict";
import test from "node:test";
import {
  approvalId,
  actorId,
  canonicalApprovalPlan,
  consumeApproval,
  createApprovalPlan,
  createApprovalRequest,
  digest,
  expireApproval,
  money,
  resolveApproval,
  revokeApproval,
} from "./index.ts";

const COMPANY = "company_apr_0001";
const PROJECT = "project_apr_0001";
const RUN = "run_apr_0001";
const REQUESTER = "actor_apr_req1";
const APPROVER = "actor_apr_app1";
const CONSUMER = "actor_apr_con1";
const ARGS = digest(`sha256:${"a".repeat(64)}`);
const PLAN_DIGEST = digest(`sha256:${"b".repeat(64)}`);
const OTHER_PLAN_DIGEST = digest(`sha256:${"c".repeat(64)}`);
const REQUESTED_AT = "2026-08-14T00:00:00.000Z";
const EXPIRES_AT = "2026-08-14T01:00:00.000Z";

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
    expiresAt: EXPIRES_AT,
    ...overrides,
  });
}

function request(
  overrides: Partial<Parameters<typeof createApprovalRequest>[0]> = {},
) {
  const requestedPlan = plan();
  return createApprovalRequest({
    approvalId: approvalId("approval_apr_0001"),
    plan: requestedPlan,
    planFingerprint: PLAN_DIGEST,
    requesterId: actorId(REQUESTER),
    requestedAt: REQUESTED_AT,
    ...overrides,
  });
}

test("the canonical plan includes every approval-bound field", () => {
  const canonical = canonicalApprovalPlan(plan());
  for (const value of [
    COMPANY,
    PROJECT,
    RUN,
    "release.publish",
    "production/site",
    ARGS,
    EXPIRES_AT,
    "JPY",
  ]) {
    assert.match(
      canonical,
      new RegExp(value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    );
  }
  assert.notEqual(
    canonicalApprovalPlan(plan({ target: "production/other" })),
    canonical,
  );
  assert.notEqual(
    canonicalApprovalPlan(plan({ maximumCost: money(1n, "JPY") })),
    canonical,
  );
});

test("an approval must expire after it is requested", () => {
  assert.throws(
    () => request({ requestedAt: EXPIRES_AT }),
    /approval value is invalid/i,
  );
});

test("a mismatched plan cannot resolve or consume an approval", () => {
  const initial = request();
  const resolved = resolveApproval(initial, {
    plan: plan({ operation: "release.delete" }),
    planFingerprint: PLAN_DIGEST,
    decision: "approved",
    approverId: actorId(APPROVER),
    resolvedAt: "2026-08-14T00:10:00.000Z",
  });
  assert.equal(resolved.kind, "rejected");
  assert.equal(resolved.reason, "fingerprint_mismatch");
  const approved = resolveApproval(initial, {
    plan: initial.plan,
    planFingerprint: PLAN_DIGEST,
    decision: "approved",
    approverId: actorId(APPROVER),
    resolvedAt: "2026-08-14T00:10:00.000Z",
  }).approval;
  const consumed = consumeApproval(approved, {
    plan: initial.plan,
    planFingerprint: OTHER_PLAN_DIGEST,
    consumedBy: actorId(CONSUMER),
    consumedAt: "2026-08-14T00:20:00.000Z",
  });
  assert.equal(consumed.kind, "rejected");
  assert.equal(consumed.reason, "fingerprint_mismatch");
});

test("rejection, expiry, and revocation are terminal and deterministic", () => {
  const rejected = resolveApproval(request(), {
    plan: plan(),
    planFingerprint: PLAN_DIGEST,
    decision: "rejected",
    approverId: actorId(APPROVER),
    resolvedAt: "2026-08-14T00:10:00.000Z",
  });
  assert.equal(rejected.approval.state, "rejected");
  assert.equal(
    resolveApproval(rejected.approval, {
      plan: plan(),
      planFingerprint: PLAN_DIGEST,
      decision: "approved",
      approverId: actorId(APPROVER),
      resolvedAt: "2026-08-14T00:11:00.000Z",
    }).reason,
    "already_resolved",
  );

  const expired = expireApproval(request(), EXPIRES_AT);
  assert.equal(expired.approval.state, "expired");
  assert.equal(
    expireApproval(expired.approval, EXPIRES_AT).reason,
    "already_expired",
  );

  const revoked = revokeApproval(
    request(),
    "2026-08-14T00:10:00.000Z",
    actorId(APPROVER),
  );
  assert.equal(revoked.approval.state, "revoked");
  assert.equal(
    revokeApproval(
      revoked.approval,
      "2026-08-14T00:11:00.000Z",
      actorId(APPROVER),
    ).reason,
    "already_revoked",
  );
});

test("an approved approval is consumed once and rejects replay", () => {
  const approved = resolveApproval(request(), {
    plan: plan(),
    planFingerprint: PLAN_DIGEST,
    decision: "approved",
    approverId: actorId(APPROVER),
    resolvedAt: "2026-08-14T00:10:00.000Z",
  }).approval;
  const consumed = consumeApproval(approved, {
    plan: plan(),
    planFingerprint: PLAN_DIGEST,
    consumedBy: actorId(CONSUMER),
    consumedAt: "2026-08-14T00:20:00.000Z",
  });
  assert.equal(consumed.kind, "changed");
  assert.equal(consumed.approval.state, "consumed");
  const replay = consumeApproval(consumed.approval, {
    plan: plan(),
    planFingerprint: PLAN_DIGEST,
    consumedBy: actorId(CONSUMER),
    consumedAt: "2026-08-14T00:21:00.000Z",
  });
  assert.equal(replay.kind, "duplicate");
  assert.equal(replay.reason, "already_consumed");
});

test("an approved approval expires at the boundary before consumption", () => {
  const approved = resolveApproval(request(), {
    plan: plan(),
    planFingerprint: PLAN_DIGEST,
    decision: "approved",
    approverId: actorId(APPROVER),
    resolvedAt: "2026-08-14T00:10:00.000Z",
  }).approval;
  const expired = consumeApproval(approved, {
    plan: plan(),
    planFingerprint: PLAN_DIGEST,
    consumedBy: actorId(CONSUMER),
    consumedAt: EXPIRES_AT,
  });
  assert.equal(expired.kind, "changed");
  assert.equal(expired.approval.state, "expired");
});
