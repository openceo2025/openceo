import assert from "node:assert/strict";
import test from "node:test";
import { createInMemoryTemporalActivities } from "./activities.ts";

const input = {
  companyId: "company_demo_01",
  projectId: "project_demo_01",
  workItemId: "work_demo_0001",
  runId: "run_demo_0001",
  correlationId: "corr_demo_0001",
  actorId: "user_demo_0001",
} as const;

const request = {
  activity: "execute_agent" as const,
  attempt: 1,
  idempotencyKey: "wf_demo:execute_agent:1",
};

test("local Temporal Activities make duplicate delivery idempotent", async () => {
  const fixture = createInMemoryTemporalActivities();

  const first = await fixture.activities.executeRunActivity(request, input);
  const duplicate = await fixture.activities.executeRunActivity(request, input);

  assert.deepEqual(duplicate, first);
  assert.deepEqual(fixture.state.activityEffects, [
    "run_demo_0001:wf_demo:execute_agent:1",
  ]);

  const event = {
    eventId: "wf_demo:event:1",
    eventType: "run.completed",
    aggregateType: "run" as const,
    aggregateId: input.runId,
    sequence: 1,
    correlationId: input.correlationId,
    causationId: "wf_demo",
    traceId: "00000000000000000000000000000001",
    source: "workflow-worker",
    visibility: "user" as const,
    payload: { workItemId: input.workItemId },
  };
  await fixture.activities.recordRuntimeEvent(event);
  await fixture.activities.recordRuntimeEvent(event);

  assert.equal(fixture.state.events.length, 1);
  assert.equal(fixture.state.events[0]?.eventId, "wf_demo:event:1");
});
