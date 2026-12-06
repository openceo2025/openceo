import assert from "node:assert/strict";
import test from "node:test";
import {
  aggregateStreams,
  approvalAudits,
  approvalRequests,
  companyState,
  companies,
  consumerCursors,
  consumerEventReceipts,
  employeeProfileState,
  employeeProfiles,
  agencies,
  agencyBilling,
  agencyState,
  employments,
  employmentState,
  idempotencyRecords,
  membershipCapabilities,
  memberships,
  outboxMessages,
  projectState,
  projects,
  runState,
  runs,
  runtimeEvents,
  workItemState,
  workItems,
} from "./schema.ts";

test("the core schema exports every durable foundation table", () => {
  for (const table of [
    companies,
    memberships,
    membershipCapabilities,
    projects,
    employeeProfiles,
    agencies,
    employments,
    workItems,
    runs,
    aggregateStreams,
    approvalRequests,
    approvalAudits,
    runtimeEvents,
    outboxMessages,
    consumerCursors,
    consumerEventReceipts,
    idempotencyRecords,
  ]) {
    assert.ok(table);
  }
});

test("the database state enums match the domain state machines", () => {
  assert.deepEqual(companyState.enumValues, ["active", "suspended", "closed"]);
  assert.deepEqual(projectState.enumValues, [
    "draft",
    "active",
    "paused",
    "archived",
  ]);
  assert.deepEqual(employeeProfileState.enumValues, [
    "draft",
    "available",
    "retired",
  ]);
  assert.deepEqual(agencyState.enumValues, ["active", "suspended", "ended"]);
  assert.deepEqual(agencyBilling.enumValues, ["monthly", "metered"]);
  assert.deepEqual(employmentState.enumValues, [
    "offered",
    "active",
    "suspended",
    "ended",
  ]);
  assert.deepEqual(workItemState.enumValues, [
    "draft",
    "ready",
    "running",
    "waiting_approval",
    "verifying",
    "blocked",
    "done",
    "failed",
    "cancelled",
  ]);
  assert.deepEqual(runState.enumValues, [
    "queued",
    "provisioning",
    "active",
    "awaiting_approval",
    "verifying",
    "completed",
    "failed",
    "cancelled",
    "timed_out",
  ]);
  assert.deepEqual(approvalRequests.state.enumValues, [
    "requested",
    "approved",
    "consumed",
    "rejected",
    "expired",
    "revoked",
  ]);
});

test("company and project identity columns are explicit", () => {
  assert.ok(companies.id);
  assert.ok(projects.id);
  assert.ok(projects.companyId);
  assert.ok(workItems.companyId);
  assert.ok(workItems.projectId);
  assert.ok(runs.companyId);
  assert.ok(runs.projectId);
  assert.ok(runs.workItemId);
});
