import assert from "node:assert/strict";
import test from "node:test";
import type { Clock, IdentifierFactory } from "@openceo/application";
import { decodeRuntimeEvent } from "@openceo/contracts";
import { LocalWorkflowRunner } from "./local-runner.ts";
import type { ActivityExecutor, RuntimeEventSink } from "./local-runner.ts";
import type { WorkItemRunInput } from "./port.ts";
import {
  applyCompletion,
  applySignal,
  decide,
  initialRunState,
  MAXIMUM_ATTEMPTS,
  RUN_ACTIVITIES,
} from "./workflows/work-item-run.ts";
import type {
  ActivityOutcome,
  ActivityRequest,
} from "./workflows/work-item-run.ts";

const INPUT: WorkItemRunInput = Object.freeze({
  companyId: "company_demo_01",
  projectId: "project_demo_01",
  workItemId: "work_demo_0001",
  runId: "run_demo_0001",
  correlationId: "corr_demo_0001",
  actorId: "user_demo_0001",
});

const FINGERPRINT =
  "sha256:0000000200000002000000020000000200000002000000020000000200000002";

function fixedClock(): Clock {
  let counter = 0;
  return {
    nowUtc(): string {
      const instant = new Date(
        Date.parse("2026-08-09T00:00:00.000Z") + counter * 250,
      );
      counter += 1;
      return instant.toISOString();
    },
  };
}

function fixedIdentifiers(): IdentifierFactory {
  const counters = new Map<string, number>();
  return {
    next(kind): string {
      const value = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, value);
      return `${kind}_${String(value).padStart(4, "0")}`;
    },
  };
}

interface Harness {
  readonly runner: LocalWorkflowRunner;
  readonly published: Readonly<Record<string, unknown>>[];
  readonly executed: ActivityRequest[];
}

function harness(
  respond: (request: ActivityRequest) => ActivityOutcome,
): Harness {
  const published: Readonly<Record<string, unknown>>[] = [];
  const executed: ActivityRequest[] = [];
  const events: RuntimeEventSink = {
    publish: (event) => published.push(event),
  };
  const activities: ActivityExecutor = {
    execute: async (request) => {
      executed.push(request);
      return { outcome: respond(request), events: [] };
    },
  };
  return {
    runner: new LocalWorkflowRunner({
      clock: fixedClock(),
      identifiers: fixedIdentifiers(),
      activities,
      events,
    }),
    published,
    executed,
  };
}

const succeed = (): ActivityOutcome => ({ kind: "succeeded" });

test("a happy run executes every activity once and completes", async () => {
  const { runner, published, executed } = harness(succeed);

  const started = await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0001",
    input: INPUT,
  });

  assert.equal(started.started, true);
  assert.deepEqual(
    executed.map((request) => request.activity),
    [...RUN_ACTIVITIES],
  );
  assert.deepEqual(
    executed.map((request) => request.attempt),
    [1, 1, 1, 1],
  );

  const description = await runner.describe("wf_demo_0001");
  assert.equal(description?.status, "completed");
  assert.equal(description?.failureCode, null);

  assert.deepEqual(
    published.map((event) => event["eventType"]),
    ["run.completed"],
  );
  for (const event of published) {
    assert.equal(decodeRuntimeEvent(event).kind, "event");
  }
});

test("the same workflow id cannot start two runs", async () => {
  const { runner, executed } = harness(succeed);

  const first = await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0001",
    input: INPUT,
  });
  const second = await runner.start({
    workflowType: "work_item_run",
    // What a resent command produces: the same derived identity, a fresh run
    // identifier the caller happened to generate. The identity wins.
    workflowId: "wf_demo_0001",
    input: { ...INPUT, runId: "run_demo_0002" },
  });

  assert.equal(first.started, true);
  assert.equal(second.started, false);
  assert.equal(second.runId, first.runId);
  assert.equal(executed.length, RUN_ACTIVITIES.length);
});

test("a retryable failure is retried up to the bound, then fails", async () => {
  const { runner, executed, published } = harness((request) =>
    request.activity === "execute_agent"
      ? { kind: "failed", failureCode: "AGENT_TIMEOUT", retryable: true }
      : succeed(),
  );

  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0002",
    input: INPUT,
  });

  const agentAttempts = executed.filter(
    (request) => request.activity === "execute_agent",
  );
  assert.equal(agentAttempts.length, MAXIMUM_ATTEMPTS);
  assert.deepEqual(
    agentAttempts.map((request) => request.attempt),
    [1, 2, 3],
  );
  // Each attempt presents its own key, so an adapter can tell a retry from a
  // redelivery of the same attempt.
  assert.equal(new Set(agentAttempts.map((r) => r.idempotencyKey)).size, 3);

  const description = await runner.describe("wf_demo_0002");
  assert.equal(description?.status, "failed");
  assert.equal(description?.failureCode, "AGENT_TIMEOUT");
  assert.deepEqual(
    published.map((event) => event["eventType"]),
    ["run.failed"],
  );
});

test("a failure that cannot succeed on retry is not retried", async () => {
  const { runner, executed } = harness((request) =>
    request.activity === "provision_sandbox"
      ? {
          kind: "failed",
          failureCode: "SANDBOX_QUOTA_EXHAUSTED",
          retryable: false,
        }
      : succeed(),
  );

  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0003",
    input: INPUT,
  });

  assert.equal(executed.length, 1, "retrying would only re-learn the answer");
  assert.equal((await runner.describe("wf_demo_0003"))?.status, "failed");
});

test("an approval pauses the run and the approval resumes it", async () => {
  const { runner, published, executed } = harness((request) =>
    request.activity === "record_artifact" && request.attempt === 1
      ? {
          kind: "approval_required",
          approvalId: "approval_demo_01",
          operation: "artifact.record",
          argumentsFingerprint: FINGERPRINT,
        }
      : succeed(),
  );

  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0004",
    input: INPUT,
  });

  const paused = await runner.describe("wf_demo_0004");
  assert.equal(paused?.status, "awaiting_approval");
  assert.equal(paused?.pendingApprovalId, "approval_demo_01");
  assert.deepEqual(
    published.map((event) => event["eventType"]),
    ["approval.requested"],
  );

  await runner.signal("wf_demo_0004", {
    kind: "approval_resolved",
    approvalId: "approval_demo_01",
    resolution: "approved",
    resolvedBy: "user_demo_0001",
    argumentsFingerprint: FINGERPRINT,
  });

  assert.equal((await runner.describe("wf_demo_0004"))?.status, "completed");
  assert.deepEqual(
    published.map((event) => event["eventType"]),
    ["approval.requested", "approval.resolved", "run.completed"],
  );
  assert.equal(
    executed.filter((request) => request.activity === "record_artifact").length,
    2,
    "the approved step runs again, now that it may proceed",
  );
});

test("a rejected approval fails the run and produces no artifact", async () => {
  const { runner, published, executed } = harness((request) =>
    request.activity === "record_artifact"
      ? {
          kind: "approval_required",
          approvalId: "approval_demo_01",
          operation: "artifact.record",
          argumentsFingerprint: FINGERPRINT,
        }
      : succeed(),
  );

  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0005",
    input: INPUT,
  });
  await runner.signal("wf_demo_0005", {
    kind: "approval_resolved",
    approvalId: "approval_demo_01",
    resolution: "rejected",
    resolvedBy: "user_demo_0001",
    argumentsFingerprint: FINGERPRINT,
  });

  const description = await runner.describe("wf_demo_0005");
  assert.equal(description?.status, "failed");
  assert.equal(description?.failureCode, "APPROVAL_REJECTED");
  assert.equal(
    executed.filter((request) => request.activity === "record_artifact").length,
    1,
    "the guarded step must not run after it was refused",
  );
  assert.equal(
    published.some((event) => event["eventType"] === "artifact.produced"),
    false,
  );
});

test("an approval for different arguments does not resolve the pause", async () => {
  const { runner } = harness((request) =>
    request.activity === "record_artifact"
      ? {
          kind: "approval_required",
          approvalId: "approval_demo_01",
          operation: "artifact.record",
          argumentsFingerprint: FINGERPRINT,
        }
      : succeed(),
  );

  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0006",
    input: INPUT,
  });

  // Right approval identifier, different arguments. Accepting it would let a
  // person's approval of one operation authorize another (INV-010).
  await runner.signal("wf_demo_0006", {
    kind: "approval_resolved",
    approvalId: "approval_demo_01",
    resolution: "approved",
    resolvedBy: "user_demo_0001",
    argumentsFingerprint:
      "sha256:0000000900000009000000090000000900000009000000090000000900000009",
  });
  assert.equal(
    (await runner.describe("wf_demo_0006"))?.status,
    "awaiting_approval",
  );

  // An approval for an identifier this run never asked about is ignored too.
  await runner.signal("wf_demo_0006", {
    kind: "approval_resolved",
    approvalId: "approval_other_1",
    resolution: "approved",
    resolvedBy: "user_demo_0001",
    argumentsFingerprint: FINGERPRINT,
  });
  assert.equal(
    (await runner.describe("wf_demo_0006"))?.status,
    "awaiting_approval",
  );
});

test("a cancel signal stops a paused run", async () => {
  const { runner, executed } = harness((request) =>
    request.activity === "execute_agent"
      ? {
          kind: "approval_required",
          approvalId: "approval_demo_02",
          operation: "agent.execute",
          argumentsFingerprint: FINGERPRINT,
        }
      : succeed(),
  );

  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0007",
    input: INPUT,
  });
  const before = executed.length;

  await runner.signal("wf_demo_0007", {
    kind: "cancel",
    reasonCode: "SUPERSEDED_BY_NEW_SCOPE",
  });

  assert.equal((await runner.describe("wf_demo_0007"))?.status, "cancelled");
  assert.equal(
    executed.length,
    before,
    "no further budget is spent after a cancel",
  );
});

test("signalling a finished run is a no-op, not an error", async () => {
  const { runner } = harness(succeed);
  await runner.start({
    workflowType: "work_item_run",
    workflowId: "wf_demo_0008",
    input: INPUT,
  });

  await runner.signal("wf_demo_0008", {
    kind: "cancel",
    reasonCode: "TOO_LATE",
  });
  assert.equal((await runner.describe("wf_demo_0008"))?.status, "completed");
  // A workflow nobody started is also not an error: the sender cannot know.
  await runner.signal("wf_unknown_01", { kind: "cancel", reasonCode: "X" });
  assert.equal(await runner.describe("wf_unknown_01"), null);
});

test("the same scenario twice produces the same events", async () => {
  const run = async () => {
    const { runner, published } = harness(succeed);
    await runner.start({
      workflowType: "work_item_run",
      workflowId: "wf_demo_0009",
      input: INPUT,
    });
    return JSON.stringify(published);
  };
  assert.equal(await run(), await run());
});

test("the decision function reads nothing but its arguments", () => {
  // Called twice with the same state, it must answer the same thing. A workflow
  // that consulted a clock or a random source could not be replayed (INV-005).
  const state = initialRunState();
  assert.deepEqual(
    decide(state, "wf_demo_0010"),
    decide(state, "wf_demo_0010"),
  );
  assert.notDeepEqual(
    decide(state, "wf_demo_0010"),
    decide(state, "wf_demo_0011"),
    "the activity key is derived from the workflow identity",
  );
});

test("a late duplicate activity completion does not advance the run twice", () => {
  // Activity delivery is at-least-once, so a repeat of an attempt that already
  // succeeded will arrive.
  const state = initialRunState();
  const completion = {
    activity: "provision_sandbox" as const,
    attempt: 1,
    outcome: succeed(),
  };
  const once = applyCompletion(state, completion);
  const twice = applyCompletion(once, completion);
  assert.equal(once.step, 1);
  assert.equal(twice.step, 1, "the repeat is ignored, not applied");
});

test("a cancel is recorded once and acted on at the next decision", () => {
  const state = initialRunState();
  const cancelled = applySignal(state, {
    kind: "cancel",
    reasonCode: "STOP",
  });
  assert.equal(cancelled.cancellationReason, "STOP");
  // Recording it twice must not change anything, and the status only moves
  // when the workflow next decides.
  assert.equal(
    applySignal(cancelled, { kind: "cancel", reasonCode: "STOP_AGAIN" }),
    cancelled,
  );
  assert.deepEqual(decide(cancelled, "wf_demo_0012"), {
    kind: "finish",
    status: "cancelled",
  });
});
