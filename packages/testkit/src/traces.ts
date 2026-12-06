import type { RuntimeEventSource, RuntimeEventType } from "@openceo/contracts";
import { fixedClock } from "./clock.ts";
import {
  sequentialIds,
  syntheticCommit,
  syntheticDigest,
  syntheticTraceId,
} from "./identifiers.ts";

/**
 * Synthetic runtime event traces: what a consumer receives for one run.
 *
 * A trace is the input every offline consumer test replays — the office
 * projection, the resume-from-cursor logic, the duplicate filter. Building them
 * once, here, is what keeps those tests agreeing about what a stream looks
 * like, instead of each inventing its own slightly different one.
 *
 * Two of the five traces are not well-formed streams, on purpose. At-least-once
 * delivery makes a repeated event and a forward gap ordinary traffic, not
 * corruption (INV-013), and a consumer that has never been handed either has
 * not been tested against the delivery guarantee it actually has.
 */

export interface RuntimeEventTrace {
  /** File stem under `fixtures/traces/v1/`. */
  readonly name: string;
  /** What a consumer is expected to do with it. */
  readonly description: string;
  /** Delivery order, which is not always sequence order. */
  readonly events: readonly Readonly<Record<string, unknown>>[];
}

const START_INSTANT = "2026-08-09T00:00:00.000Z";
const STEP_MILLISECONDS = 250;
/** How long after the fact the Control Plane is taken to have recorded it. */
const RECORD_DELAY_MILLISECONDS = 100;

const AGGREGATE_ID = "run_demo_0001";
const CORRELATION_ID = "corr_demo_0001";
const COMMIT = syntheticCommit(1);

interface Step {
  readonly eventType: RuntimeEventType;
  readonly source: RuntimeEventSource;
  readonly payload: Readonly<Record<string, unknown>>;
}

/**
 * Builds one well-formed stream from an ordered list of facts.
 *
 * Sequence is the position in the list, one-based, because sequence is the
 * reduction order of an aggregate and the fixtures must not model a producer
 * that skips or reuses one. The anomaly traces below are derived from a
 * well-formed stream rather than built with broken numbering, so each one
 * differs from the healthy case in exactly the way its name says.
 */
function buildStream(
  steps: readonly Step[],
): readonly Readonly<Record<string, unknown>>[] {
  const clock = fixedClock(START_INSTANT, STEP_MILLISECONDS);
  const eventIds = sequentialIds("evt");
  const causationIds = sequentialIds("activity");

  return Object.freeze(
    steps.map((step, index) => {
      const occurredAt = clock.tick();
      const recordedAt = new Date(
        Date.parse(occurredAt) + RECORD_DELAY_MILLISECONDS,
      ).toISOString();
      return Object.freeze({
        schemaVersion: 1,
        eventId: eventIds.next(),
        eventType: step.eventType,
        aggregateType: "run",
        aggregateId: AGGREGATE_ID,
        sequence: index + 1,
        occurredAt,
        recordedAt,
        correlationId: CORRELATION_ID,
        causationId: causationIds.next(),
        traceId: syntheticTraceId(1),
        source: step.source,
        visibility: "user",
        payload: step.payload,
      });
    }),
  );
}

/** A run that reads context, writes a file, builds, and completes. */
const HAPPY_PATH_STEPS: readonly Step[] = [
  {
    eventType: "context.read",
    source: "agent-runtime",
    payload: {
      resourceKind: "work_item",
      resourceRef: "work_demo_0001",
      contentDigest: syntheticDigest(2),
    },
  },
  {
    eventType: "file.written",
    source: "sandbox",
    payload: {
      projectRelativePath: "src/office/scene.ts",
      operation: "created",
      contentIncluded: false,
      contentDigest: syntheticDigest(3),
    },
  },
  {
    eventType: "command.started",
    source: "sandbox",
    payload: {
      program: "pnpm",
      argumentCount: 2,
      commandDigest: syntheticDigest(4),
      workingDirectory: "packages/game",
    },
  },
  {
    eventType: "command.completed",
    source: "sandbox",
    payload: {
      commandDigest: syntheticDigest(4),
      outcome: "succeeded",
      exitCode: 0,
      durationMilliseconds: 1840,
      outputDigest: syntheticDigest(5),
    },
  },
  {
    eventType: "build.started",
    source: "sandbox",
    payload: { target: "godot:web", sourceCommit: COMMIT },
  },
  {
    eventType: "build.completed",
    source: "sandbox",
    payload: {
      target: "godot:web",
      outcome: "succeeded",
      durationMilliseconds: 42000,
      logDigest: syntheticDigest(6),
    },
  },
  {
    eventType: "artifact.produced",
    source: "workflow-worker",
    payload: {
      artifactId: "artifact_demo_01",
      kind: "build",
      contentDigest: syntheticDigest(7),
      sizeBytes: 10485760,
      sourceCommit: COMMIT,
    },
  },
  {
    eventType: "run.completed",
    source: "workflow-worker",
    payload: {
      workItemId: "work_demo_0001",
      attempt: 1,
      durationMilliseconds: 128000,
    },
  },
];

/** A run that pauses for one bound approval before producing an artifact. */
const APPROVAL_STEPS: readonly Step[] = [
  {
    eventType: "context.read",
    source: "agent-runtime",
    payload: {
      resourceKind: "work_item",
      resourceRef: "work_demo_0002",
      contentDigest: syntheticDigest(8),
    },
  },
  {
    eventType: "file.written",
    source: "sandbox",
    payload: {
      projectRelativePath: "src/office/scene.ts",
      operation: "updated",
      contentIncluded: false,
      contentDigest: syntheticDigest(9),
    },
  },
  {
    eventType: "approval.requested",
    source: "workflow-worker",
    payload: {
      approvalId: "approval_demo_01",
      operation: "release.publish",
      argumentsFingerprint: syntheticDigest(10),
      expiresAt: "2026-08-09T01:00:00.000Z",
      maximumCost: { minorUnits: "5000", currency: "JPY" },
    },
  },
  {
    eventType: "approval.resolved",
    source: "control-api",
    payload: {
      approvalId: "approval_demo_01",
      resolution: "approved",
      resolvedBy: "user_demo_0001",
      // Repeats the requested fingerprint: an approval that resolved a
      // different fingerprint would be approving something else (INV-010).
      argumentsFingerprint: syntheticDigest(10),
    },
  },
  {
    eventType: "artifact.produced",
    source: "workflow-worker",
    payload: {
      artifactId: "artifact_demo_02",
      kind: "package",
      contentDigest: syntheticDigest(11),
      sizeBytes: 2097152,
      sourceCommit: COMMIT,
    },
  },
  {
    eventType: "run.completed",
    source: "workflow-worker",
    payload: {
      workItemId: "work_demo_0002",
      attempt: 1,
      durationMilliseconds: 96000,
    },
  },
];

/** Index of the event the anomaly traces act on, zero-based. */
const ANOMALY_INDEX = 3;

function eventAt(
  events: readonly Readonly<Record<string, unknown>>[],
  index: number,
): Readonly<Record<string, unknown>> {
  const event = events[index];
  if (event === undefined) {
    throw new Error(`A trace has no event at index ${index}.`);
  }
  return event;
}

/**
 * Builds every trace from scratch.
 *
 * Exported as a function rather than only as a constant so that determinism is
 * testable: calling it twice must produce the same bytes. A constant alone
 * could hide a clock read behind module caching, which would look stable inside
 * one process and differ between regenerations.
 */
export function buildRuntimeEventTraces(): readonly RuntimeEventTrace[] {
  const happyPath = buildStream(HAPPY_PATH_STEPS);
  const approvalRequired = buildStream(APPROVAL_STEPS);

  return Object.freeze([
    {
      name: "happy-path",
      description:
        "A complete run with no delivery anomaly. Every event is valid v1 and the sequence is contiguous from 1.",
      events: happyPath,
    },
    {
      name: "approval-required",
      description:
        "A run that pauses for one fingerprint-bound approval, resumes after it is approved, and completes.",
      events: approvalRequired,
    },
    {
      // What at-least-once delivery looks like when it works as specified, not
      // a producer bug. A consumer deduplicates on eventId and treats the
      // second copy as a no-op; one that reduces it twice doubles a counter.
      name: "duplicate-delivery",
      description:
        "The happy path with one event delivered twice, byte for byte. A consumer deduplicates on eventId and reduces it once.",
      events: Object.freeze([
        ...happyPath.slice(0, ANOMALY_INDEX + 1),
        eventAt(happyPath, ANOMALY_INDEX),
        ...happyPath.slice(ANOMALY_INDEX + 1),
      ]),
    },
    {
      // The surrounding sequence numbers are untouched, so the hole is visible
      // as a jump. A forward gap means an event exists that this consumer has
      // not seen: it triggers a replay from persisted storage and is never
      // silently skipped, because skipping makes the projection quietly wrong
      // instead of loudly behind.
      name: "sequence-gap",
      description:
        "The happy path with one event missing. The jump in sequence must trigger a replay, never a silent skip.",
      events: Object.freeze(
        happyPath.filter((_, index) => index !== ANOMALY_INDEX),
      ),
    },
    {
      // Everything before and after is valid v1. The unreadable event is kept
      // for diagnosis and rendered as a neutral unknown activity; it must not
      // stop the rest of the stream, or one out-of-date producer could take
      // down the whole office.
      name: "unsupported-version",
      description:
        "The happy path with one event carrying an unsupported schemaVersion. It is retained for diagnosis and the rest of the stream still projects.",
      events: Object.freeze(
        happyPath.map((event, index) =>
          index === ANOMALY_INDEX
            ? Object.freeze({ ...event, schemaVersion: 2 })
            : event,
        ),
      ),
    },
  ]);
}

export const RUNTIME_EVENT_TRACES: readonly RuntimeEventTrace[] =
  buildRuntimeEventTraces();

export function traceNamed(name: string): RuntimeEventTrace {
  const trace = RUNTIME_EVENT_TRACES.find((entry) => entry.name === name);
  if (trace === undefined) {
    throw new Error(`No runtime event trace is named ${name}.`);
  }
  return trace;
}
