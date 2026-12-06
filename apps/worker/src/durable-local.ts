import { createHash } from "node:crypto";
import {
  decodeRuntimeEvent,
  type RuntimeEventEnvelope,
} from "@openceo/contracts";
import {
  createActivityExecutionRepository,
  createDurableRepositories,
} from "@openceo/database";
import type {
  ActivityExecutionRecord,
  Database,
  RuntimeEventDraft,
} from "@openceo/database";
import { FixtureAgentRuntime } from "@openceo/agent-runtime";
import type {
  AgentEventSink,
  AgentScript,
  AgentToolEffect,
} from "@openceo/agent-runtime";
import { LocalSandbox } from "@openceo/sandbox";
import type { Workspace, WorkspacePolicy } from "@openceo/sandbox";
import { traceIdFromCorrelation } from "@openceo/observability";
import type { Telemetry } from "@openceo/observability";
import type { ActivityRequest, WorkItemRunInput } from "@openceo/workflows";
import type {
  RuntimeEventRequest,
  TemporalActivityExecution,
  TemporalRunActivities,
} from "./protocol.ts";

const SOURCE_COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";
const APPROVAL_ID = "approval_e2e_artifact_01";
const APPROVAL_FINGERPRINT =
  "sha256:0000000200000002000000020000000200000002000000020000000200000002";

const POLICY: WorkspacePolicy = Object.freeze({
  allowedPrograms: ["pnpm"],
  commandTimeoutMilliseconds: 30_000,
  maximumOutputBytes: 65_536,
  maximumFileBytes: 262_144,
  networkAccess: false,
});

const SCRIPT: AgentScript = Object.freeze({
  name: "durable-office-scene",
  calls: [
    {
      tool: "read_context",
      arguments: { resourceKind: "work_item", resourceRef: "work_e2e_0001" },
    },
    {
      tool: "write_file",
      arguments: {
        projectRelativePath: "src/office/scene.ts",
        contents: "export const officeScene = { version: 1 };\n",
      },
    },
    {
      tool: "run_command",
      arguments: { program: "pnpm", commandArguments: ["test"] },
    },
    {
      tool: "finish",
      arguments: { summaryCode: "SCENE_SKELETON_ADDED", filesChanged: 1 },
    },
  ],
});

export interface DurableLocalActivityOptions {
  readonly db: Database;
  readonly rootDirectory: string;
  readonly clock?: () => string;
  readonly requireArtifactApproval?: boolean;
  readonly failVerification?: boolean;
  readonly telemetry?: Telemetry;
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return "[" + value.map(stableJson).join(",") + "]";
  }
  if (typeof value !== "object" || value === null) {
    return JSON.stringify(value);
  }
  const object = value as Record<string, unknown>;
  return (
    "{" +
    Object.keys(object)
      .sort()
      .map((key) => JSON.stringify(key) + ":" + stableJson(object[key]))
      .join(",") +
    "}"
  );
}

function digest(value: string): string {
  return "sha256:" + createHash("sha256").update(value, "utf8").digest("hex");
}

function workspaceIdFor(runId: string): string {
  return "sbx_" + digest(runId).slice("sha256:".length, "sha256:".length + 24);
}

function artifactIdFor(runId: string): string {
  return (
    "artifact_" + digest(runId).slice("sha256:".length, "sha256:".length + 24)
  );
}

type ActivityEvent = TemporalActivityExecution["events"][number];

function traceIdFor(correlationId: string): string {
  try {
    return traceIdFromCorrelation(correlationId);
  } catch {
    return "00000000000000000000000000000001";
  }
}

function eventTelemetryAttributes(
  event: ActivityEvent | RuntimeEventRequest,
): Readonly<Record<string, unknown>> {
  const attributes: Record<string, unknown> = {
    "event.type": event.eventType,
    "event.source": event.source,
  };
  if ("sequence" in event) {
    attributes["event.id"] = event.eventId;
    attributes["event.sequence"] = event.sequence;
    attributes["event.visibility"] = event.visibility;
  }
  const payload = event.payload;
  if (typeof payload["artifactId"] === "string") {
    attributes["artifact.id"] = payload["artifactId"];
  }
  if (typeof payload["kind"] === "string") {
    attributes["artifact.kind"] = payload["kind"];
  }
  if (typeof payload["contentDigest"] === "string") {
    attributes["artifact.content_digest"] = payload["contentDigest"];
  }
  if (typeof payload["sizeBytes"] === "number") {
    attributes["artifact.size_bytes"] = payload["sizeBytes"];
  }
  if (typeof payload["sourceCommit"] === "string") {
    attributes["source.commit"] = payload["sourceCommit"];
  }
  if (typeof payload["outcome"] === "string") {
    attributes["outcome"] = payload["outcome"];
  }
  return attributes;
}

function telemetryEventName(eventType: string): string {
  if (eventType === "artifact.produced") {
    return "artifact.produced";
  }
  if (
    eventType === "context.read" ||
    eventType === "file.written" ||
    eventType === "command.started" ||
    eventType === "command.completed"
  ) {
    return "tool.event";
  }
  return "runtime.event";
}

function recordTelemetry(
  telemetry: Telemetry | undefined,
  name: string,
  context: {
    readonly traceId: string;
    readonly correlationId: string;
    readonly workflowId?: string;
    readonly runId?: string;
    readonly activity?: string;
  },
  attributes: Readonly<Record<string, unknown>>,
): void {
  if (telemetry === undefined) {
    return;
  }
  try {
    telemetry.record(name, context, attributes);
  } catch {
    // Observability is deliberately non-authoritative. A malformed optional
    // record must not turn a successful Activity or event append into a retry.
  }
}

function recordActivityTelemetry(
  options: DurableLocalActivityOptions,
  request: ActivityRequest,
  input: WorkItemRunInput,
  result: TemporalActivityExecution,
): void {
  const context = {
    traceId: traceIdFor(input.correlationId),
    correlationId: input.correlationId,
    runId: input.runId,
    activity: request.activity,
  };
  recordTelemetry(options.telemetry, "activity.execute", context, {
    "activity.name": request.activity,
    "activity.attempt": request.attempt,
    outcome: result.outcome.kind,
  });
  for (const event of result.events) {
    recordTelemetry(
      options.telemetry,
      telemetryEventName(event.eventType),
      context,
      eventTelemetryAttributes(event),
    );
  }
}

function recordRuntimeTelemetry(
  telemetry: Telemetry | undefined,
  event: RuntimeEventRequest,
): void {
  recordTelemetry(
    telemetry,
    telemetryEventName(event.eventType),
    {
      traceId: event.traceId,
      correlationId: event.correlationId,
      workflowId: event.causationId,
      runId: event.aggregateId,
    },
    eventTelemetryAttributes(event),
  );
}

function sandboxFor(
  options: DurableLocalActivityOptions,
  input: WorkItemRunInput,
): LocalSandbox {
  let identifierCalls = 0;
  return new LocalSandbox({
    rootDirectory: options.rootDirectory,
    programs: {
      "pnpm test": {
        exitCode: 0,
        output: "1 passing\n",
        durationMilliseconds: 1840,
      },
    },
    identifiers: () => {
      identifierCalls += 1;
      return identifierCalls === 1
        ? workspaceIdFor(input.runId)
        : artifactIdFor(input.runId);
    },
  });
}

async function workspaceFor(
  options: DurableLocalActivityOptions,
  input: WorkItemRunInput,
): Promise<{ readonly sandbox: LocalSandbox; readonly workspace: Workspace }> {
  const sandbox = sandboxFor(options, input);
  const workspace = await sandbox.create({
    runId: input.runId,
    projectId: input.projectId,
    policy: POLICY,
  });
  return { sandbox, workspace };
}

function toolExecutor(
  sandbox: LocalSandbox,
  workspace: Workspace,
): {
  readonly invoke: (
    tool: "read_context" | "write_file" | "run_command",
    toolArguments: Readonly<Record<string, unknown>>,
  ) => Promise<AgentToolEffect>;
} {
  return {
    invoke: async (tool, toolArguments) => {
      if (tool === "read_context") {
        return {
          events: [
            {
              eventType: "context.read",
              payload: {
                resourceKind: String(toolArguments["resourceKind"]),
                resourceRef: String(toolArguments["resourceRef"]),
                contentDigest: null,
              },
            },
          ],
        };
      }
      if (tool === "write_file") {
        const written = await sandbox.writeFile(workspace, {
          projectRelativePath: String(toolArguments["projectRelativePath"]),
          contents: String(toolArguments["contents"]),
        });
        return {
          events: [
            {
              eventType: "file.written",
              payload: {
                projectRelativePath: written.projectRelativePath,
                operation: written.operation,
                contentIncluded: false,
                contentDigest: written.contentDigest,
              },
            },
          ],
        };
      }
      const rawArguments = toolArguments["commandArguments"];
      if (!Array.isArray(rawArguments)) {
        return { events: [] };
      }
      const commandArguments = rawArguments.map(String);
      const program = String(toolArguments["program"]);
      const result = await sandbox.runCommand(workspace, {
        program,
        commandArguments,
        workingDirectory: ".",
      });
      return {
        events: [
          {
            eventType: "command.started",
            payload: {
              program,
              argumentCount: commandArguments.length,
              commandDigest: result.commandDigest,
              workingDirectory: ".",
            },
          },
          {
            eventType: "command.completed",
            payload: {
              commandDigest: result.commandDigest,
              outcome: result.outcome,
              exitCode: result.exitCode,
              durationMilliseconds: result.durationMilliseconds,
              outputDigest: result.outputDigest,
            },
          },
        ],
      };
    },
  };
}

function executionFromStored(
  stored: ActivityExecutionRecord,
): TemporalActivityExecution {
  const events = stored.events.map((event) => {
    const eventType = event["eventType"];
    const source = event["source"];
    const payload = event["payload"];
    if (
      typeof eventType !== "string" ||
      typeof source !== "string" ||
      typeof payload !== "object" ||
      payload === null ||
      Array.isArray(payload)
    ) {
      throw new Error("Stored Activity event is invalid");
    }
    const payloadRecord = Object.fromEntries(Object.entries(payload));
    return {
      eventType,
      source,
      payload: payloadRecord,
    };
  });
  const outcome = stored.outcome;
  const kind = outcome["kind"];
  if (kind === "succeeded") {
    return { outcome: { kind: "succeeded" }, events };
  }
  if (
    kind === "approval_required" &&
    typeof outcome["approvalId"] === "string" &&
    typeof outcome["operation"] === "string" &&
    typeof outcome["argumentsFingerprint"] === "string"
  ) {
    return {
      outcome: {
        kind: "approval_required",
        approvalId: outcome["approvalId"],
        operation: outcome["operation"],
        argumentsFingerprint: outcome["argumentsFingerprint"],
      },
      events,
    };
  }
  if (
    kind === "failed" &&
    typeof outcome["failureCode"] === "string" &&
    typeof outcome["retryable"] === "boolean"
  ) {
    return {
      outcome: {
        kind: "failed",
        failureCode: outcome["failureCode"],
        retryable: outcome["retryable"],
      },
      events,
    };
  }
  throw new Error("Stored Activity outcome is invalid");
}

function storedRecord(
  key: string,
  fingerprint: string,
  input: WorkItemRunInput,
  request: ActivityRequest,
  result: TemporalActivityExecution,
): ActivityExecutionRecord {
  return {
    activityKey: key,
    requestFingerprint: fingerprint,
    companyId: input.companyId,
    projectId: input.projectId,
    runId: input.runId,
    activity: request.activity,
    attempt: request.attempt,
    outcome: { ...result.outcome },
    events: result.events.map((event) => ({
      eventType: event.eventType,
      source: event.source,
      payload: { ...event.payload },
    })),
  };
}

function eventDraft(
  event: RuntimeEventRequest,
  occurredAt: string,
): RuntimeEventDraft {
  const decoded = decodeRuntimeEvent({
    schemaVersion: 1,
    eventId: event.eventId,
    eventType: event.eventType,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    sequence: event.sequence,
    occurredAt,
    recordedAt: occurredAt,
    correlationId: event.correlationId,
    causationId: event.causationId,
    traceId: event.traceId,
    source: event.source,
    ...(event.employmentId === undefined
      ? {}
      : { employmentId: event.employmentId }),
    visibility: event.visibility,
    payload: event.payload,
  });
  if (decoded.kind !== "event") {
    throw new Error("Temporal Activity produced an invalid runtime event");
  }
  const value: RuntimeEventEnvelope = decoded.event;
  return {
    schemaVersion: value.schemaVersion,
    eventId: value.eventId,
    eventType: value.eventType,
    aggregateType: value.aggregateType,
    aggregateId: value.aggregateId,
    occurredAt: value.occurredAt,
    recordedAt: value.recordedAt,
    correlationId: value.correlationId,
    causationId: value.causationId,
    traceId: value.traceId,
    source: value.source,
    ...(value.employmentId === undefined
      ? {}
      : { employmentId: value.employmentId }),
    visibility: value.visibility,
    payload: value.payload,
  };
}

async function executeFresh(
  options: DurableLocalActivityOptions,
  request: ActivityRequest,
  input: WorkItemRunInput,
): Promise<TemporalActivityExecution> {
  if (request.activity === "provision_sandbox") {
    await workspaceFor(options, input);
    return { outcome: { kind: "succeeded" }, events: [] };
  }

  const { sandbox, workspace } = await workspaceFor(options, input);
  if (request.activity === "execute_agent") {
    const events: TemporalActivityExecution["events"][number][] = [];
    const sink: AgentEventSink = {
      emit: (eventType, payload) => {
        events.push({
          eventType,
          source: "sandbox",
          payload: payload as Readonly<Record<string, unknown>>,
        });
      },
    };
    const agent = new FixtureAgentRuntime({
      scripts: { [input.workItemId]: SCRIPT },
    });
    const result = await agent.execute(
      {
        runId: input.runId,
        workItemId: input.workItemId,
        correlationId: input.correlationId,
        objective: "Add the office scene skeleton.",
      },
      {
        tools: ["read_context", "write_file", "run_command", "finish"],
        maximumToolCalls: 12,
      },
      toolExecutor(sandbox, workspace),
      sink,
    );
    return {
      outcome:
        result.outcome === "succeeded"
          ? { kind: "succeeded" }
          : {
              kind: "failed",
              failureCode: result.failureCode,
              retryable: result.retryable,
            },
      events,
    };
  }

  if (request.activity === "verify_build") {
    const failed = options.failVerification === true;
    return {
      outcome: failed
        ? {
            kind: "failed",
            failureCode: "BUILD_VERIFICATION_FAILED",
            retryable: false,
          }
        : { kind: "succeeded" },
      events: [
        {
          eventType: "build.started",
          source: "sandbox",
          payload: { target: "godot:web", sourceCommit: SOURCE_COMMIT },
        },
        {
          eventType: "build.completed",
          source: "sandbox",
          payload: {
            target: "godot:web",
            outcome: failed ? "failed" : "succeeded",
            durationMilliseconds: failed ? 1200 : 4200,
            logDigest: null,
          },
        },
      ],
    };
  }

  if (options.requireArtifactApproval === true && request.attempt === 1) {
    return {
      outcome: {
        kind: "approval_required",
        approvalId: APPROVAL_ID,
        operation: "artifact.record",
        argumentsFingerprint: APPROVAL_FINGERPRINT,
      },
      events: [],
    };
  }

  const artifact = await sandbox.recordArtifact(
    workspace,
    "src/office/scene.ts",
    "build",
    SOURCE_COMMIT,
  );
  return {
    outcome: { kind: "succeeded" },
    events: [
      {
        eventType: "artifact.produced",
        source: "workflow-worker",
        payload: {
          artifactId: artifact.artifactId,
          kind: artifact.kind,
          contentDigest: artifact.contentDigest,
          sizeBytes: artifact.sizeBytes,
          sourceCommit: artifact.sourceCommit,
        },
      },
    ],
  };
}

export function createDurableLocalActivities(
  options: DurableLocalActivityOptions,
): TemporalRunActivities {
  const repositories = createDurableRepositories(options.db);
  const activityResults = createActivityExecutionRepository(options.db);
  const clock = options.clock ?? (() => new Date().toISOString());

  return {
    executeRunActivity: async (request, input) => {
      const key = input.runId + ":" + request.idempotencyKey;
      const fingerprint = stableJson({ request, input });
      const existing = await activityResults.find(key);
      if (existing !== null) {
        if (existing.requestFingerprint !== fingerprint) {
          throw new Error("Activity idempotency key was reused for new input");
        }
        const result = executionFromStored(existing);
        recordActivityTelemetry(options, request, input, result);
        return result;
      }

      const freshResult = await executeFresh(options, request, input);
      const stored = await activityResults.record(
        storedRecord(key, fingerprint, input, request, freshResult),
      );
      if (stored.requestFingerprint !== fingerprint) {
        throw new Error("Activity idempotency key was reused for new input");
      }
      const storedResult = executionFromStored(stored);
      recordActivityTelemetry(options, request, input, storedResult);
      return storedResult;
    },

    recordRuntimeEvent: async (event) => {
      await repositories.events.append(eventDraft(event, clock()));
      recordRuntimeTelemetry(options.telemetry, event);
    },
  };
}
