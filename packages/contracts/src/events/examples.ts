import { RUNTIME_EVENT_TYPES } from "./payloads.ts";
import type { RuntimeEventType } from "./payloads.ts";

/**
 * One synthetic example per event type.
 *
 * They are contract documentation and generator input, not evidence: no run
 * produced them, no person appears in them, and every identifier is a
 * placeholder. They exist so that each payload schema is demonstrably
 * satisfiable and so that a reader of `contracts/events/v1/` can see the shape
 * without running anything.
 *
 * Values are fixed literals. Anything derived from a clock, a counter, or a
 * random source would make the generated files differ between runs, and
 * byte-reproducibility is what proves the committed files were generated rather
 * than edited.
 */
const SHA256_A =
  "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
const SHA256_B =
  "sha256:9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
const COMMIT = "0f1e2d3c4b5a69788796a5b4c3d2e1f001234567";

export interface RuntimeEventExample {
  readonly eventType: RuntimeEventType;
  /** File stem under `contracts/events/v1/examples/`. */
  readonly name: string;
  readonly event: Readonly<Record<string, unknown>>;
}

function example(
  eventType: RuntimeEventType,
  sequence: number,
  source: string,
  visibility: string,
  payload: Readonly<Record<string, unknown>>,
): RuntimeEventExample {
  const second = String(sequence).padStart(2, "0");
  return {
    eventType,
    name: eventType.replaceAll(".", "-"),
    // Written in envelope declaration order so the file reads like the schema.
    event: {
      schemaVersion: 1,
      eventId: `evt_demo_00${second}`,
      eventType,
      aggregateType: "run",
      aggregateId: "run_demo_0001",
      sequence,
      occurredAt: `2026-08-09T00:00:${second}.000Z`,
      recordedAt: `2026-08-09T00:00:${second}.100Z`,
      correlationId: "corr_demo_0001",
      causationId: "activity_demo_0001",
      traceId: "0123456789abcdef0123456789abcdef",
      source,
      visibility,
      payload,
    },
  };
}

export const RUNTIME_EVENT_EXAMPLES: readonly RuntimeEventExample[] =
  Object.freeze([
    example("context.read", 1, "agent-runtime", "user", {
      resourceKind: "mind_atlas_node",
      resourceRef: "private.projects.openceo.brief",
      contentDigest: SHA256_A,
    }),
    example("command.started", 2, "sandbox", "user", {
      program: "pnpm",
      argumentCount: 2,
      commandDigest: SHA256_A,
      workingDirectory: "packages/game",
    }),
    example("command.completed", 3, "sandbox", "user", {
      commandDigest: SHA256_A,
      outcome: "succeeded",
      exitCode: 0,
      durationMilliseconds: 1840,
      outputDigest: SHA256_B,
    }),
    example("file.written", 4, "sandbox", "user", {
      projectRelativePath: "src/example.ts",
      operation: "updated",
      contentIncluded: false,
      contentDigest: SHA256_B,
    }),
    example("build.started", 5, "sandbox", "user", {
      target: "godot:web",
      sourceCommit: COMMIT,
    }),
    example("build.completed", 6, "sandbox", "user", {
      target: "godot:web",
      outcome: "succeeded",
      durationMilliseconds: 42000,
      logDigest: SHA256_B,
    }),
    example("approval.requested", 7, "workflow-worker", "user", {
      approvalId: "approval_demo_01",
      operation: "release.publish",
      argumentsFingerprint: SHA256_A,
      expiresAt: "2026-08-09T01:00:00.000Z",
      maximumCost: { minorUnits: "5000", currency: "JPY" },
    }),
    example("approval.resolved", 8, "control-api", "user", {
      approvalId: "approval_demo_01",
      resolution: "approved",
      resolvedBy: "user_demo_0001",
      argumentsFingerprint: SHA256_A,
    }),
    example("artifact.produced", 9, "workflow-worker", "user", {
      artifactId: "artifact_demo_01",
      kind: "build",
      contentDigest: SHA256_B,
      sizeBytes: 10485760,
      sourceCommit: COMMIT,
    }),
    example("release.published", 10, "publisher", "user", {
      releaseId: "release_demo_01",
      channel: "own_web",
      providerReference: "catalog/openceo-demo/1.0.0",
      artifactDigest: SHA256_B,
    }),
    example("run.completed", 11, "workflow-worker", "user", {
      workItemId: "work_demo_0001",
      attempt: 1,
      durationMilliseconds: 128000,
    }),
    // A failed run of a second attempt, so the example set covers an attempt
    // counter that is not one.
    example("run.failed", 12, "workflow-worker", "user", {
      workItemId: "work_demo_0002",
      attempt: 2,
      failureCode: "SANDBOX_PROVISION_TIMEOUT",
      retryable: true,
    }),
    example("agent.activity", 13, "agent-runtime", "user", {
      activity: "using_tool",
      tool: "Read",
    }),
    example("agent.observed", 14, "agent-runtime", "user", {
      activity: "reading",
      tool: "Read",
      server: null,
      path: "docs/README.md",
      thought: null,
    }),
    example("agent.stepped", 15, "agent-runtime", "user", {
      activity: "reading",
      tool: "Read",
      server: null,
      path: "野菜カード/ルール メモ.md",
      thought: null,
    }),
  ]);

/**
 * Every event type has an example. Checked here as well as in the tests so that
 * the generator cannot silently emit an incomplete example set.
 */
export function missingExampleEventTypes(): readonly RuntimeEventType[] {
  const covered = new Set(
    RUNTIME_EVENT_EXAMPLES.map((entry) => entry.eventType),
  );
  return RUNTIME_EVENT_TYPES.filter((eventType) => !covered.has(eventType));
}
