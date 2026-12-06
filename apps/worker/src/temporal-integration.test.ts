import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { Worker } from "@temporalio/worker";
import type { ActivityRequest, WorkItemRunInput } from "@openceo/workflows";
import { TemporalWorkflowClient } from "./client.ts";
import { createTemporalWorker } from "./worker.ts";
import type {
  RuntimeEventRequest,
  TemporalActivityExecution,
  TemporalRunActivities,
} from "./protocol.ts";

const enabled = process.env["OPENCEO_TEMPORAL_INTEGRATION"] === "1";
const address = process.env["OPENCEO_TEMPORAL_ADDRESS"] ?? "127.0.0.1:57233";

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function waitForStatus(
  client: TemporalWorkflowClient,
  workflowId: string,
  status: string,
): Promise<void> {
  for (let attempt = 0; attempt < 120; attempt += 1) {
    const current = await client.describe(workflowId);
    if (current?.status === status) {
      return;
    }
    await wait(100);
  }
  const last = await client.describe(workflowId);
  throw new Error(
    `Workflow ${workflowId} did not reach ${status}; last=${JSON.stringify(last)}`,
  );
}

function restartableActivities(): {
  readonly activities: TemporalRunActivities;
  readonly effects: readonly string[];
  readonly events: readonly RuntimeEventRequest[];
} {
  const results = new Map<string, TemporalActivityExecution>();
  const effects: string[] = [];
  const events = new Map<string, RuntimeEventRequest>();
  const activities: TemporalRunActivities = {
    async executeRunActivity(
      request: ActivityRequest,
      input: WorkItemRunInput,
    ): Promise<TemporalActivityExecution> {
      const key = `${input.runId}:${request.idempotencyKey}`;
      const existing = results.get(key);
      if (existing !== undefined) {
        return existing;
      }
      effects.push(key);
      const result: TemporalActivityExecution =
        request.activity === "record_artifact" && request.attempt === 1
          ? {
              outcome: {
                kind: "approval_required",
                approvalId: "approval_tmp_001",
                operation: "artifact.record",
                argumentsFingerprint:
                  "sha256:0000000200000002000000020000000200000002000000020000000200000002",
              },
              events: [],
            }
          : { outcome: { kind: "succeeded" }, events: [] };
      results.set(key, result);
      return result;
    },
    async recordRuntimeEvent(event: RuntimeEventRequest): Promise<void> {
      if (!events.has(event.eventId)) {
        events.set(event.eventId, event);
      }
    },
  };
  return {
    activities,
    get effects(): readonly string[] {
      return Object.freeze([...effects]);
    },
    get events(): readonly RuntimeEventRequest[] {
      return Object.freeze([...events.values()]);
    },
  };
}

test(
  "Temporal workflow resumes approval after worker restart and replays its captured history",
  { skip: !enabled, timeout: 120_000 },
  async () => {
    const fixture = restartableActivities();
    const workflowId = `tmp-001-${Date.now().toString(36)}`;
    const taskQueue = `openceo-tmp-${workflowId}`;
    const connected = await TemporalWorkflowClient.connect({
      address,
      taskQueue,
    });
    const input = {
      companyId: "company_tmp_001",
      projectId: "project_tmp_001",
      workItemId: "work_tmp_001",
      runId: `run-${workflowId}`,
      correlationId: "corr_tmp_001",
      actorId: "user_tmp_001",
      approvalExpiresAt: "2099-01-01T00:00:00.000Z",
    } as const;
    let first: Awaited<ReturnType<typeof createTemporalWorker>> | undefined;
    let second: Awaited<ReturnType<typeof createTemporalWorker>> | undefined;
    let firstRun: Promise<void> | undefined;
    let secondRun: Promise<void> | undefined;

    try {
      first = await createTemporalWorker({
        address,
        taskQueue,
        activities: fixture.activities,
        identity: `${workflowId}-first`,
      });
      firstRun = first.worker.run();
      const started = await connected.client.start({
        workflowType: "work_item_run",
        workflowId,
        input,
      });
      assert.equal(started.started, true);
      await waitForStatus(connected.client, workflowId, "awaiting_approval");

      // The durable state is now on the server. Shutting down this process
      // must not lose the approval wait or re-run the completed first attempt.
      first.worker.shutdown();
      await firstRun;
      await first.connection.close();
      first = undefined;

      second = await createTemporalWorker({
        address,
        taskQueue,
        activities: fixture.activities,
        identity: `${workflowId}-second`,
      });
      secondRun = second.worker.run();
      await connected.client.signal(workflowId, {
        kind: "approval_resolved",
        approvalId: "approval_tmp_001",
        resolution: "approved",
        resolvedBy: "user_tmp_001",
        argumentsFingerprint:
          "sha256:0000000200000002000000020000000200000002000000020000000200000002",
      });
      await waitForStatus(connected.client, workflowId, "completed");

      const artifactAttempts = fixture.effects.filter((effect) =>
        effect.includes(":record_artifact:"),
      );
      assert.deepEqual(artifactAttempts, [
        `${input.runId}:${workflowId}:record_artifact:1`,
        `${input.runId}:${workflowId}:record_artifact:2`,
      ]);
      assert.equal(
        fixture.events.filter((event) => event.eventType === "run.completed")
          .length,
        1,
      );

      const history = await connected.client.fetchHistory(workflowId);
      await Worker.runReplayHistory(
        {
          workflowsPath: fileURLToPath(
            new URL("./workflows.ts", import.meta.url),
          ),
        },
        history,
        workflowId,
      );
    } finally {
      if (first !== undefined) {
        first.worker.shutdown();
        await firstRun;
        await first.connection.close();
      }
      if (second !== undefined) {
        second.worker.shutdown();
        await secondRun;
        await second.connection.close();
      }
      await connected.close();
    }
  },
);
