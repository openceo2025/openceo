import assert from "node:assert/strict";
import test from "node:test";
import {
  LangfuseTelemetryAdapter,
  RecordingTelemetryExporter,
  SentryTelemetryAdapter,
  Telemetry,
  sanitizeAttributes,
  traceIdFromCorrelation,
} from "./index.ts";
import type {
  TelemetryContext,
  TelemetryErrorRecord,
  TelemetryRecord,
} from "./index.ts";

const CONTEXT: TelemetryContext = Object.freeze({
  traceId: traceIdFromCorrelation("corr_obs_0001"),
  correlationId: "corr_obs_0001",
  workflowId: "wf_obs_0001",
  runId: "run_obs_0001",
});

const CLOCK = Object.freeze({
  nowUtc: () => "2026-08-14T00:00:00.000Z",
});

test("telemetry is inert without an explicitly configured exporter", async () => {
  const telemetry = new Telemetry({ clock: CLOCK });
  telemetry.record("command.accepted", CONTEXT, {
    "command.type": "work_item.start",
  });
  telemetry.captureError("NOT_AUTHORIZED", CONTEXT);
  await telemetry.flush();
  assert.equal(telemetry.failureCount, 0);
});

test("one trace correlates command, workflow, activity, tool, event, and artifact", async () => {
  const exporter = new RecordingTelemetryExporter();
  const telemetry = new Telemetry({ exporter, clock: CLOCK });
  for (const [name, attributes] of [
    ["command.accepted", { "command.type": "work_item.start" }],
    ["workflow.started", { "workflow.id": "wf_obs_0001" }],
    ["activity.execute", { "activity.name": "execute_agent" }],
    ["tool.event", { "tool.name": "write_file" }],
    ["runtime.event", { "event.type": "file.written" }],
    [
      "artifact.produced",
      {
        "artifact.id": "artifact_obs_0001",
        "source.commit": "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567",
      },
    ],
  ] as const) {
    telemetry.record(name, CONTEXT, attributes);
  }
  await telemetry.flush();

  const records = exporter.records();
  assert.deepEqual(
    [...new Set(records.map((record) => record.traceId))],
    [CONTEXT.traceId],
  );
  assert.deepEqual(
    records.map((record) => record.name),
    [
      "command.accepted",
      "workflow.started",
      "activity.execute",
      "tool.event",
      "runtime.event",
      "artifact.produced",
    ],
  );
  assert.ok(
    records.every((record) => record.correlationId === CONTEXT.correlationId),
  );
});

test("allowlist redacts secrets, personal data, and unbounded values", () => {
  const sanitized = sanitizeAttributes({
    "event.type": "command.completed",
    "source.commit": "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567",
    "api.token": "sk-demo-secret",
    "user.email": "person@example.com",
    "prompt.text": "private prompt body",
    "tool.name": { raw: "arguments" },
    "unknown.field": "dropped",
  });
  const serialized = JSON.stringify(sanitized);
  assert.equal(serialized.includes("sk-demo-secret"), false);
  assert.equal(serialized.includes("person@example.com"), false);
  assert.equal(serialized.includes("private prompt body"), false);
  assert.equal(sanitized.redactionCount, 5);
  assert.equal(sanitized.attributes["event.type"], "command.completed");
  assert.equal(
    sanitized.attributes["source.commit"],
    "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567",
  );
});

test("sampling can be explicitly disabled", async () => {
  const exporter = new RecordingTelemetryExporter();
  const telemetry = new Telemetry({
    exporter,
    sampling: "always_off",
    clock: CLOCK,
  });
  telemetry.record("command.accepted", CONTEXT);
  await telemetry.flush();
  assert.deepEqual(exporter.records(), []);
});

test("exporter failure is isolated from business code", async () => {
  const exporter = {
    export: (record: TelemetryRecord) => {
      void record;
      throw new Error("exporter unavailable");
    },
    exportError: (record: TelemetryErrorRecord) => {
      void record;
      throw new Error("error exporter unavailable");
    },
  };
  const telemetry = new Telemetry({ exporter, clock: CLOCK });
  const businessState = { authorized: false };
  telemetry.record("command.accepted", CONTEXT);
  telemetry.captureError("INTERNAL_ERROR", CONTEXT);
  businessState.authorized = true;
  await telemetry.flush();
  assert.equal(businessState.authorized, true);
  assert.equal(telemetry.failureCount, 2);
});

test("Sentry and Langfuse are ports, not SDK imports", async () => {
  const errors: string[] = [];
  const traces: string[] = [];
  const sentry = new SentryTelemetryAdapter({
    captureError: (record) => {
      errors.push(record.errorCode);
    },
  });
  const langfuse = new LangfuseTelemetryAdapter({
    exportTrace: (record) => {
      traces.push(record.name);
    },
    exportError: (record) => {
      errors.push(record.errorCode);
    },
  });
  const exporter = new RecordingTelemetryExporter();
  const telemetry = new Telemetry({ exporter, clock: CLOCK });
  telemetry.captureError("INTERNAL_ERROR", CONTEXT);
  await sentry.captureError({
    kind: "error",
    traceId: CONTEXT.traceId,
    correlationId: CONTEXT.correlationId,
    errorCode: "SENTRY_TEST",
    attributes: {},
    redactionCount: 0,
  });
  await langfuse.export({
    kind: "span",
    name: "langfuse.test",
    traceId: CONTEXT.traceId,
    spanId: "span_obs_0001",
    parentSpanId: null,
    correlationId: CONTEXT.correlationId,
    startedAt: FIXED_TIME,
    endedAt: FIXED_TIME,
    status: "ok",
    attributes: {},
    redactionCount: 0,
  });
  await telemetry.flush();
  assert.deepEqual(errors, ["SENTRY_TEST"]);
  assert.deepEqual(traces, ["langfuse.test"]);
});

const FIXED_TIME = "2026-08-14T00:00:00.000Z";
