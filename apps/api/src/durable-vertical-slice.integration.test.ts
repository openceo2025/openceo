import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import test from "node:test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "@temporalio/worker";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { eq, inArray } from "drizzle-orm";
import {
  CAPABILITIES,
  ProjectEventStream,
  type Clock,
  type EventStreamFrame,
  type EventStreamSession,
  type IdentifierFactory,
} from "@openceo/application";
import {
  decodeRuntimeEvent,
  parseCommandResult,
  type RuntimeEventEnvelope,
} from "@openceo/contracts";
import {
  LOCAL_DATABASE_OPTIONS,
  activityExecutions,
  companies,
  companyScope,
  consumerCursors,
  consumerEventReceipts,
  createRepositories,
  idempotencyRecords,
  membershipScope,
  membershipCapabilities,
  memberships,
  openDatabase,
  outboxMessages,
  projectScope,
  projects,
  runtimeEvents,
  aggregateStreams,
  runs,
  workItems,
} from "@openceo/database";
import { companyId, projectId, workItemId } from "@openceo/domain";
import {
  RecordingTelemetryExporter,
  Telemetry,
  traceIdFromCorrelation,
} from "@openceo/observability";
import {
  TemporalWorkflowClient,
  createDurableLocalActivities,
  createTemporalWorker,
} from "@openceo/worker";
import type { WorkItemRunInput } from "@openceo/workflows";
import {
  DurableCommandService,
  DurableOutboxPublisher,
  buildServer,
  createDatabaseAuthorizationPolicy,
  principal,
} from "./index.ts";

const enabled = process.env["OPENCEO_DURABLE_INTEGRATION"] === "1";
const address = process.env["OPENCEO_TEMPORAL_ADDRESS"] ?? "127.0.0.1:57233";

const COMPANY = "company_e2e002";
const PROJECT = "project_e2e002";
const WORK_ITEM = "work_e2e002";
const ACTOR = "user_e2e002";
const RUN = "run_e2e002_0001";
const REJECTED_RUN = "run_e2e002_rejected";
const EXPIRED_RUN = "run_e2e002_expired";
const CONSUMER = "office-e2e002";
const FIXED_NOW = "2026-08-14T00:00:00.000Z";
const APPROVAL_FINGERPRINT =
  "sha256:0000000200000002000000020000000200000002000000020000000200000002";
const SOURCE_COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";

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

async function readUntilHeartbeat(
  session: EventStreamSession,
): Promise<readonly EventStreamFrame[]> {
  const frames: EventStreamFrame[] = [];
  for (let attempt = 0; attempt < 32; attempt += 1) {
    const frame = await session.next(5_000);
    frames.push(frame);
    if (frame.kind === "heartbeat") {
      return Object.freeze([...frames]);
    }
    if (frame.kind === "closed") {
      throw new Error(`Event stream closed: ${frame.reason}`);
    }
    if (frame.kind === "gap") {
      throw new Error(
        `Event stream gap at ${String(frame.expectedSequence)} from ${String(frame.cursor)}`,
      );
    }
  }
  throw new Error("Event stream did not become idle");
}

function eventFrames(
  frames: readonly EventStreamFrame[],
): readonly RuntimeEventEnvelope[] {
  return Object.freeze(
    frames.flatMap((frame) => (frame.kind === "event" ? [frame.event] : [])),
  );
}

function payloadOf(
  event: RuntimeEventEnvelope,
): Readonly<Record<string, unknown>> {
  return Object.fromEntries(Object.entries(event.payload));
}

function runInput(runId: string, correlationId: string): WorkItemRunInput {
  return Object.freeze({
    companyId: COMPANY,
    projectId: PROJECT,
    workItemId: WORK_ITEM,
    runId,
    correlationId,
    actorId: ACTOR,
    approvalExpiresAt: "2099-01-01T00:00:00.000Z",
  });
}

function identifierFactory(): IdentifierFactory {
  return {
    next: (kind) => {
      if (kind !== "run") {
        throw new Error(`Unexpected identifier kind: ${kind}`);
      }
      return RUN;
    },
  };
}

function clock(): Clock {
  return { nowUtc: () => FIXED_NOW };
}

async function cleanup(
  db: ReturnType<typeof openDatabase>["db"],
): Promise<void> {
  const aggregateIds = [RUN, REJECTED_RUN, EXPIRED_RUN];
  const eventRows = await db
    .select({ eventId: runtimeEvents.eventId })
    .from(runtimeEvents)
    .where(inArray(runtimeEvents.aggregateId, aggregateIds));
  const eventIds = eventRows.map((row) => row.eventId);
  if (eventIds.length > 0) {
    await db
      .delete(consumerEventReceipts)
      .where(inArray(consumerEventReceipts.eventId, eventIds));
    await db
      .delete(outboxMessages)
      .where(inArray(outboxMessages.eventId, eventIds));
    await db
      .delete(idempotencyRecords)
      .where(inArray(idempotencyRecords.eventId, eventIds));
    await db
      .delete(runtimeEvents)
      .where(inArray(runtimeEvents.eventId, eventIds));
  }
  await db
    .delete(activityExecutions)
    .where(inArray(activityExecutions.runId, aggregateIds));
  await db
    .delete(consumerCursors)
    .where(inArray(consumerCursors.aggregateId, aggregateIds));
  await db
    .delete(aggregateStreams)
    .where(inArray(aggregateStreams.aggregateId, aggregateIds));
  await db
    .delete(idempotencyRecords)
    .where(eq(idempotencyRecords.companyId, COMPANY));
  await db.delete(runs).where(eq(runs.id, RUN));
  await db.delete(workItems).where(eq(workItems.id, WORK_ITEM));
  await db.delete(projects).where(eq(projects.id, PROJECT));
  await db
    .delete(membershipCapabilities)
    .where(eq(membershipCapabilities.companyId, COMPANY));
  await db.delete(memberships).where(eq(memberships.companyId, COMPANY));
  await db.delete(companies).where(eq(companies.id, COMPANY));
}

function command(commandId: string): Readonly<Record<string, unknown>> {
  return Object.freeze({
    schemaVersion: 1,
    commandId,
    commandType: "work_item.start",
    companyId: COMPANY,
    projectId: PROJECT,
    requestedAt: FIXED_NOW,
    correlationId: "corr_e2e002_0001",
    idempotencyKey: "e2e002-start-0001",
    actor: { kind: "human", id: ACTOR },
    payload: { workItemId: WORK_ITEM },
  });
}

async function stopWorker(
  handle: Awaited<ReturnType<typeof createTemporalWorker>> | undefined,
  running: Promise<void> | undefined,
): Promise<void> {
  if (handle === undefined) {
    return;
  }
  handle.worker.shutdown();
  await running;
  await handle.connection.close();
}

test(
  "E2E-002 durable local slice survives API and worker restart",
  {
    skip: enabled
      ? false
      : "set OPENCEO_DURABLE_INTEGRATION=1 to run PostgreSQL and Temporal",
    concurrency: false,
    timeout: 180_000,
  },
  async () => {
    const database = openDatabase(
      process.env["DATABASE_URL"] ?? LOCAL_DATABASE_OPTIONS,
    );
    const rootDirectory = await mkdtemp(join(tmpdir(), "openceo-e2e002-"));
    const migrationsFolder = fileURLToPath(
      new URL("../../../packages/database/migrations", import.meta.url),
    );
    const token = `${process.pid}_${Date.now().toString(36)}`;
    const workflowId = `wf_e2e002_${token}`;
    const rejectedWorkflowId = `wf_e2e002_rejected_${token}`;
    const expiredWorkflowId = `wf_e2e002_expired_${token}`;
    const taskQueue = `openceo-e2e002-${token}`;
    const starts: Promise<unknown>[] = [];
    let connected:
      Awaited<ReturnType<typeof TemporalWorkflowClient.connect>> | undefined;
    let firstWorker:
      Awaited<ReturnType<typeof createTemporalWorker>> | undefined;
    let secondWorker:
      Awaited<ReturnType<typeof createTemporalWorker>> | undefined;
    let firstRun: Promise<void> | undefined;
    let secondRun: Promise<void> | undefined;
    let firstApp: Awaited<ReturnType<typeof buildServer>> | undefined;
    let secondApp: Awaited<ReturnType<typeof buildServer>> | undefined;
    let firstSession:
      | (Awaited<ReturnType<ProjectEventStream["open"]>> & {
          readonly kind: "opened";
        })
      | undefined;
    let secondSession:
      | (Awaited<ReturnType<ProjectEventStream["open"]>> & {
          readonly kind: "opened";
        })
      | undefined;

    try {
      await migrate(database.db, { migrationsFolder });
      await cleanup(database.db);
      const telemetryExporter = new RecordingTelemetryExporter();
      const telemetry = new Telemetry({
        exporter: telemetryExporter,
        clock: clock(),
      });
      const repositories = createRepositories(database.db);
      const company = companyId(COMPANY);
      const project = projectId(PROJECT);
      const workItem = workItemId(WORK_ITEM);
      await repositories.companies.insert({ companyId: company });
      await repositories.memberships.insert(membershipScope(company, ACTOR), {
        role: "owner",
      });
      for (const capability of CAPABILITIES) {
        await repositories.memberships.grant(membershipScope(company, ACTOR), {
          capability,
        });
      }
      await repositories.projects.insert(companyScope(company), project);
      await repositories.workItems.insert(
        projectScope(company, project),
        workItem,
      );

      const authorization = createDatabaseAuthorizationPolicy(repositories);
      const stream = new ProjectEventStream({
        authorization,
        store: repositories.consumers,
      });
      const publisher = new DurableOutboxPublisher({
        db: database.db,
        stream,
        targetFor: async (event) =>
          event.aggregateType === "run" &&
          event.aggregateId.startsWith("run_e2e002_")
            ? {
                companyId: COMPANY,
                projectId: PROJECT,
                aggregateType: "run",
                aggregateId: event.aggregateId,
              }
            : null,
      });

      connected = await TemporalWorkflowClient.connect({ address, taskQueue });
      const createApp = () => {
        const commands = new DurableCommandService({
          db: database.db,
          clock: clock(),
          identifiers: identifierFactory(),
          authorization,
          telemetry,
          onAccepted: (recorded, acceptedCommand) => {
            if (acceptedCommand.commandType !== "work_item.start") {
              return;
            }
            if (connected === undefined) {
              throw new Error("Temporal client is not connected");
            }
            starts.push(
              connected.client.start({
                workflowType: "work_item_run",
                workflowId,
                input: runInput(
                  recorded.aggregateId,
                  acceptedCommand.correlationId,
                ),
              }),
            );
          },
        });
        return buildServer({
          commands,
          authorization,
          eventStream: stream,
          identity: {
            authenticate: () => principal(ACTOR),
          },
          release: "e2e-002-local",
          isReady: () => true,
          requestId: () => "req_e2e002",
        });
      };

      firstWorker = await createTemporalWorker({
        address,
        taskQueue,
        identity: `${workflowId}-first`,
        activities: createDurableLocalActivities({
          db: database.db,
          rootDirectory,
          clock: () => FIXED_NOW,
          requireArtifactApproval: true,
          telemetry,
        }),
      });
      firstRun = firstWorker.worker.run();

      firstApp = createApp();
      const firstResponse = await firstApp.inject({
        method: "POST",
        url: "/v1/commands",
        headers: { "x-openceo-actor": ACTOR },
        payload: command("cmd_e2e002_0001"),
      });
      assert.equal(firstResponse.statusCode, 202);
      const accepted = parseCommandResult(
        JSON.parse(firstResponse.body) as unknown,
      );
      assert.equal(accepted.result.outcome, "accepted");
      assert.equal(accepted.result.aggregateId, RUN);
      await starts[0];
      await firstApp.close();
      firstApp = undefined;

      await waitForStatus(connected.client, workflowId, "awaiting_approval");

      const opened = await stream.open({
        companyId: COMPANY,
        projectId: PROJECT,
        aggregateType: "run",
        aggregateId: RUN,
        consumerId: CONSUMER,
        principal: principal(ACTOR),
      });
      assert.equal(opened.kind, "opened");
      if (opened.kind !== "opened") {
        throw new Error("The authorized event stream did not open");
      }
      firstSession = opened;
      await publisher.drainUntilEmpty();
      const waitingFrames = await readUntilHeartbeat(firstSession.session);
      const waitingEvents = eventFrames(waitingFrames);
      assert.deepEqual(
        waitingEvents.map((event) => event.eventType),
        [
          "context.read",
          "file.written",
          "command.started",
          "command.completed",
          "build.started",
          "build.completed",
          "approval.requested",
        ],
      );
      assert.equal(firstSession.session.cursor, 7);
      firstSession.session.close("client");
      firstSession = undefined;

      // The API is reconstructed from the same durable database. The retry
      // returns the original run and does not schedule another workflow.
      secondApp = createApp();
      const duplicateResponse = await secondApp.inject({
        method: "POST",
        url: "/v1/commands",
        headers: { "x-openceo-actor": ACTOR },
        payload: command("cmd_e2e002_0002"),
      });
      assert.equal(duplicateResponse.statusCode, 202);
      const duplicate = parseCommandResult(
        JSON.parse(duplicateResponse.body) as unknown,
      );
      assert.equal(duplicate.result.outcome, "duplicate");
      assert.equal(duplicate.result.aggregateId, RUN);
      assert.equal(starts.length, 1);
      await secondApp.close();
      secondApp = undefined;

      // A worker restart while the workflow is waiting preserves the approval
      // pause. The new Activity object reads the same result ledger and the
      // same sandbox workspace.
      await stopWorker(firstWorker, firstRun);
      firstWorker = undefined;
      firstRun = undefined;
      secondWorker = await createTemporalWorker({
        address,
        taskQueue,
        identity: `${workflowId}-second`,
        activities: createDurableLocalActivities({
          db: database.db,
          rootDirectory,
          clock: () => FIXED_NOW,
          requireArtifactApproval: true,
          telemetry,
        }),
      });
      secondRun = secondWorker.worker.run();
      await connected.client.signal(workflowId, {
        kind: "approval_resolved",
        approvalId: "approval_e2e_artifact_01",
        resolution: "approved",
        resolvedBy: ACTOR,
        argumentsFingerprint: APPROVAL_FINGERPRINT,
      });
      await waitForStatus(connected.client, workflowId, "completed");
      await publisher.drainUntilEmpty();

      const reconnected = await stream.open({
        companyId: COMPANY,
        projectId: PROJECT,
        aggregateType: "run",
        aggregateId: RUN,
        consumerId: CONSUMER,
        principal: principal(ACTOR),
      });
      assert.equal(reconnected.kind, "opened");
      if (reconnected.kind !== "opened") {
        throw new Error("The reconnecting event stream did not open");
      }
      secondSession = reconnected;
      const resumedFrames = await readUntilHeartbeat(secondSession.session);
      const resumedEvents = eventFrames(resumedFrames);
      assert.deepEqual(
        resumedEvents.map((event) => event.eventType),
        ["approval.resolved", "artifact.produced", "run.completed"],
      );
      assert.equal(secondSession.session.cursor, 10);

      const allEvents = [...waitingEvents, ...resumedEvents];
      assert.deepEqual(
        allEvents.map((event) => event.sequence),
        Array.from({ length: 10 }, (_, index) => index + 1),
      );
      for (const event of allEvents) {
        assert.equal(decodeRuntimeEvent(event).kind, "event");
        assert.equal(event.aggregateId, RUN);
        assert.equal(event.correlationId, "corr_e2e002_0001");
        assert.equal(event.causationId, workflowId);
        assert.equal(event.traceId, traceIdFromCorrelation("corr_e2e002_0001"));
      }
      const artifact = allEvents.find(
        (event) => event.eventType === "artifact.produced",
      );
      const build = allEvents.find(
        (event) => event.eventType === "build.completed",
      );
      assert.ok(artifact);
      assert.ok(build);
      const artifactPayload = payloadOf(artifact);
      const buildPayload = payloadOf(build);
      assert.equal(artifactPayload["sourceCommit"], SOURCE_COMMIT);
      assert.match(
        String(artifactPayload["contentDigest"]),
        /^sha256:[0-9a-f]{64}$/,
      );
      assert.equal(buildPayload["outcome"], "succeeded");
      assert.ok(
        allEvents.some(
          (event) =>
            event.eventType === "command.completed" &&
            payloadOf(event)["outputDigest"] !== null,
        ),
      );
      secondSession.session.close("client");
      secondSession = undefined;

      const rejectedStarted = await connected.client.start({
        workflowType: "work_item_run",
        workflowId: rejectedWorkflowId,
        input: runInput(REJECTED_RUN, "corr_e2e002_rejected"),
      });
      assert.equal(rejectedStarted.started, true);
      await waitForStatus(
        connected.client,
        rejectedWorkflowId,
        "awaiting_approval",
      );
      await connected.client.signal(rejectedWorkflowId, {
        kind: "approval_resolved",
        approvalId: "approval_e2e_artifact_01",
        resolution: "rejected",
        resolvedBy: ACTOR,
        argumentsFingerprint: APPROVAL_FINGERPRINT,
      });
      await waitForStatus(connected.client, rejectedWorkflowId, "failed");

      const expiredStarted = await connected.client.start({
        workflowType: "work_item_run",
        workflowId: expiredWorkflowId,
        input: runInput(EXPIRED_RUN, "corr_e2e002_expired"),
      });
      assert.equal(expiredStarted.started, true);
      await waitForStatus(
        connected.client,
        expiredWorkflowId,
        "awaiting_approval",
      );
      await connected.client.signal(expiredWorkflowId, {
        kind: "approval_resolved",
        approvalId: "approval_e2e_artifact_01",
        resolution: "expired",
        resolvedBy: null,
        argumentsFingerprint: APPROVAL_FINGERPRINT,
      });
      await waitForStatus(connected.client, expiredWorkflowId, "failed");
      await publisher.drainUntilEmpty();

      const rejectedEvents = await repositories.events.replay({
        aggregateType: "run",
        aggregateId: REJECTED_RUN,
      });
      const expiredEvents = await repositories.events.replay({
        aggregateType: "run",
        aggregateId: EXPIRED_RUN,
      });
      for (const events of [rejectedEvents, expiredEvents]) {
        assert.equal(
          events.some((event) => event.eventType === "artifact.produced"),
          false,
        );
        assert.equal(events.at(-1)?.eventType, "run.failed");
      }

      const executionRows = await database.db
        .select({
          runId: activityExecutions.runId,
          activity: activityExecutions.activity,
          attempt: activityExecutions.attempt,
        })
        .from(activityExecutions)
        .where(
          inArray(activityExecutions.runId, [RUN, REJECTED_RUN, EXPIRED_RUN]),
        );
      const countByRun = new Map<string, number>();
      for (const row of executionRows) {
        countByRun.set(row.runId, (countByRun.get(row.runId) ?? 0) + 1);
      }
      assert.equal(countByRun.get(RUN), 5);
      assert.equal(countByRun.get(REJECTED_RUN), 4);
      assert.equal(countByRun.get(EXPIRED_RUN), 4);
      assert.equal(
        executionRows.filter(
          (row) => row.runId === RUN && row.activity === "record_artifact",
        ).length,
        2,
        "approval retry is one durable second attempt, not a duplicate effect",
      );

      const history = await connected.client.fetchHistory(workflowId);
      await Worker.runReplayHistory(
        {
          workflowsPath: fileURLToPath(
            new URL("../../worker/src/workflows.ts", import.meta.url),
          ),
        },
        history,
        workflowId,
      );

      await telemetry.flush();
      const traceRecords = telemetryExporter
        .records()
        .filter(
          (record) =>
            record.traceId === traceIdFromCorrelation("corr_e2e002_0001"),
        );
      const traceNames = new Set(traceRecords.map((record) => record.name));
      assert.equal(
        traceRecords.every(
          (record) => record.correlationId === "corr_e2e002_0001",
        ),
        true,
      );
      for (const name of [
        "command.accepted",
        "activity.execute",
        "tool.event",
        "runtime.event",
        "artifact.produced",
      ]) {
        assert.equal(traceNames.has(name), true, `missing telemetry ${name}`);
      }
      assert.equal(
        traceRecords.some(
          (record) => record.attributes["workflow.id"] === workflowId,
        ),
        true,
      );
      assert.equal(
        traceRecords.some(
          (record) =>
            record.attributes["artifact.content_digest"] !== undefined,
        ),
        true,
      );
    } finally {
      if (firstSession !== undefined) {
        firstSession.session.close("client");
      }
      if (secondSession !== undefined) {
        secondSession.session.close("client");
      }
      if (firstApp !== undefined) {
        await firstApp.close();
      }
      if (secondApp !== undefined) {
        await secondApp.close();
      }
      await stopWorker(firstWorker, firstRun);
      await stopWorker(secondWorker, secondRun);
      if (connected !== undefined) {
        await connected.close();
      }
      await cleanup(database.db);
      await database.close();
      await rm(rootDirectory, { recursive: true, force: true });
    }
  },
);
