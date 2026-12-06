import type { EventDelivery } from "../../client/ports.ts";
import { WORLD } from "../data/index.ts";

/**
 * Turning the written opening into deliveries.
 *
 * The office reduces the same runtime events the Control Plane emits, so what
 * the data file holds is a short form of those events rather than a vocabulary
 * of its own: which run, whose doing it was, and what happened. Everything else
 * about an envelope is boilerplate this fills in.
 *
 * That matters more than convenience. If the office understood a private kind
 * of event, then wiring it to the live stream later would mean rewriting what
 * it understands, and the fixture would have been proving the wrong thing all
 * along (INV-001).
 */

/** What a written line of the opening says. */
export interface WrittenEvent {
  readonly run: string;
  readonly employment: string;
  readonly event: string;
  readonly payload?: Readonly<Record<string, unknown>> | undefined;
}

/**
 * A fixed instant.
 *
 * The office never reads a clock to decide what is true, and a timestamp that
 * moved would make two runs of the same fixture produce two different offices.
 */
const FIXED_TIME = "2026-08-23T00:00:00.000Z";

/** Stand-in digests and a commit, so the shapes are the wire's shapes. */
const DIGEST =
  "sha256:0000000300000003000000030000000300000003000000030000000300000003";
const COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";

/**
 * Payloads the office's own events need, by type.
 *
 * These are the shapes `contracts/events/v1/examples/` holds, and they have to
 * be: the client decodes the opening with the same validator the wire is
 * checked by, so a payload invented to read plausibly is refused and the office
 * opens empty. Nothing here is content — a digest, a count, a path — because an
 * event stream reaches the browser (INV-016).
 */
const PAYLOADS: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  "context.read": {
    resourceKind: "work_item",
    resourceRef: "work_item_demo_0001",
    contentDigest: DIGEST,
  },
  "file.written": {
    projectRelativePath: "src/office/scene.ts",
    operation: "created",
    contentIncluded: false,
    contentDigest: DIGEST,
  },
  "command.started": {
    program: "pnpm",
    argumentCount: 2,
    commandDigest: DIGEST,
    workingDirectory: "apps/web",
  },
  "build.started": { target: "web:office", sourceCommit: COMMIT },
  "approval.requested": {
    approvalId: "approval-demo-0001",
    operation: "release.publish",
    argumentsFingerprint: DIGEST,
    expiresAt: FIXED_TIME,
    maximumCost: { minorUnits: "800", currency: "JPY" },
  },
  "approval.resolved": {
    approvalId: "approval-demo-0001",
    resolution: "approved",
    resolvedBy: "user-demo-0001",
    argumentsFingerprint: DIGEST,
  },
  "artifact.produced": {
    artifactId: "artifact-demo-0001",
    kind: "build",
    contentDigest: DIGEST,
    sizeBytes: 2048,
    sourceCommit: COMMIT,
  },
  "run.completed": {
    workItemId: "work-item-demo-0001",
    attempt: 1,
    durationMilliseconds: 128000,
  },
  "run.failed": {
    workItemId: "work-item-demo-0001",
    attempt: 1,
    failureCode: "AGENT_ABANDONED",
    retryable: false,
  },
};

/**
 * Every event type the office knows how to write.
 *
 * Read back out of the table rather than listed beside it, so a type added
 * without a payload cannot slip past the test that decodes them all.
 */
export const OFFICE_EVENT_TYPES: readonly string[] = Object.freeze(
  Object.keys(PAYLOADS),
);

/** Which producer each event type plausibly comes from. */
const SOURCE: Readonly<Record<string, string>> = {
  "approval.requested": "workflow-worker",
  "approval.resolved": "control-api",
  "run.completed": "workflow-worker",
  "run.failed": "workflow-worker",
  "build.started": "sandbox",
  "build.completed": "sandbox",
};

/**
 * Builds envelopes, keeping one sequence per run.
 *
 * Sequence is per aggregate, and every run is its own aggregate, so a counter
 * per run is what makes the deliveries something the projection will accept
 * rather than read as a gap.
 */
export function createStream(): {
  /** The envelope as it would arrive on the wire. */
  envelope(written: WrittenEvent): Record<string, unknown>;
  /** The same value, already decoded into a delivery. */
  next(written: WrittenEvent): EventDelivery;
} {
  const sequences = new Map<string, number>();
  let count = 0;

  const envelope = (written: WrittenEvent): Record<string, unknown> => {
    const sequence = (sequences.get(written.run) ?? 0) + 1;
    sequences.set(written.run, sequence);
    count += 1;
    const value = {
      schemaVersion: 1 as const,
      eventId: `evt_office_${String(count).padStart(4, "0")}`,
      eventType: written.event,
      aggregateType: "run" as const,
      aggregateId: written.run,
      sequence,
      occurredAt: FIXED_TIME,
      recordedAt: FIXED_TIME,
      correlationId: "corr_office_0001",
      causationId: "activity_office_0001",
      traceId: "00000000000000000000000000000001",
      source: SOURCE[written.event] ?? "sandbox",
      employmentId: written.employment,
      visibility: "user" as const,
      payload: {
        ...(PAYLOADS[written.event] ?? {}),
        ...(written.payload ?? {}),
      },
    };
    return value;
  };

  return {
    envelope,
    next: (written) => ({ kind: "event", event: envelope(written) as never }),
  };
}

/** The opening situation, as written in `data/world.ts`. */
export const opening = (): readonly WrittenEvent[] =>
  WORLD.opening as readonly WrittenEvent[];
