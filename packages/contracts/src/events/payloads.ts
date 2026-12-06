import { Type } from "@sinclair/typebox";
import type { TObject, TProperties } from "@sinclair/typebox";
import {
  Attempt,
  CommitSha,
  Digest,
  Label,
  Money,
  NonNegativeInteger,
  Nullable,
  OpaqueId,
  ProjectRelativePath,
  Reference,
  StableCode,
  UtcTimestamp,
  WorkspacePath,
} from "../schema/primitives.ts";

/**
 * Payload schemas for the initial event vocabulary of
 * `docs/contracts/runtime-events.md`.
 *
 * Three rules shape every payload here.
 *
 * 1. **References, not content.** A payload names what happened and points at
 *    the evidence. Source text, command output, prompts, tokens, and personal
 *    data stay in access-controlled artifacts with their own retention policy
 *    (INV-016). Every string field is length bounded so that a payload cannot
 *    quietly become a log transport.
 * 2. **No optional properties.** A value that may be absent is spelled
 *    `null`, so an omitted key and an explicit "no value" are not two encodings
 *    of the same fact. Fixtures and digests are compared byte for byte.
 * 3. **`additionalProperties: false` everywhere.** An extra field would reach
 *    the office projection unvalidated.
 */

function payload<TShape extends TProperties>(
  properties: TShape,
): TObject<TShape> {
  return Type.Object(properties, { additionalProperties: false });
}

/** A registered context resource was read, for example a Mind Atlas node. */
export const ContextReadPayload = payload({
  resourceKind: Type.Union([
    Type.Literal("mind_atlas_node"),
    Type.Literal("repository_file"),
    Type.Literal("artifact"),
    Type.Literal("work_item"),
  ]),
  /** Node path, repository path, or artifact identity. Never the content. */
  resourceRef: Reference,
  /** Digest of what was read, so provenance survives without the bytes. */
  contentDigest: Nullable(Digest),
});

/** Sandbox file content changed. */
export const FileWrittenPayload = payload({
  projectRelativePath: ProjectRelativePath,
  operation: Type.Union([
    Type.Literal("created"),
    Type.Literal("updated"),
    Type.Literal("deleted"),
  ]),
  /**
   * Whether the file body was captured as a separate artifact. It is never
   * carried in this payload, whatever this flag says.
   */
  contentIncluded: Type.Boolean(),
  contentDigest: Nullable(Digest),
});

/**
 * A sandbox command began.
 *
 * The argument vector is reduced to a program name, a count, and a digest.
 * Arguments routinely contain tokens, URLs with credentials, and file contents,
 * and an event stream reaches the browser.
 */
export const CommandStartedPayload = payload({
  program: Label,
  argumentCount: NonNegativeInteger,
  /** Digest of the canonical argument vector; correlates the two events. */
  commandDigest: Digest,
  workingDirectory: ProjectRelativePath,
});

/** A sandbox command ended with a captured result. */
export const CommandCompletedPayload = payload({
  commandDigest: Digest,
  outcome: Type.Union([
    Type.Literal("succeeded"),
    Type.Literal("failed"),
    Type.Literal("killed"),
  ]),
  /** `null` when the process was signalled and never returned a status. */
  exitCode: Nullable(Type.Integer({ minimum: 0, maximum: 255 })),
  durationMilliseconds: NonNegativeInteger,
  /** Digest of the captured output artifact, not the output itself. */
  outputDigest: Nullable(Digest),
});

/** A verified build operation began. */
export const BuildStartedPayload = payload({
  /** Build target label such as `godot:web`. */
  target: Label,
  sourceCommit: CommitSha,
});

/** A build finished with evidence. */
export const BuildCompletedPayload = payload({
  target: Label,
  outcome: Type.Union([Type.Literal("succeeded"), Type.Literal("failed")]),
  durationMilliseconds: NonNegativeInteger,
  logDigest: Nullable(Digest),
});

/**
 * A workflow paused for one exact approval.
 *
 * The payload carries the fingerprint, not the arguments. A projection has to
 * show what is being asked without becoming a second, unauthorized copy of the
 * request (INV-010); the arguments themselves are fetched through an authorized
 * read.
 */
export const ApprovalRequestedPayload = payload({
  approvalId: OpaqueId,
  /** Operation kind such as `release.publish`. */
  operation: Label,
  /** Digest over the canonical arguments the approval is bound to. */
  argumentsFingerprint: Digest,
  expiresAt: UtcTimestamp,
  /** Cost ceiling, or `null` when the operation spends nothing. */
  maximumCost: Nullable(Money),
});

/** An approval request reached a decision, an expiry, or a revocation. */
export const ApprovalResolvedPayload = payload({
  approvalId: OpaqueId,
  resolution: Type.Union([
    Type.Literal("approved"),
    Type.Literal("rejected"),
    Type.Literal("expired"),
    Type.Literal("revoked"),
  ]),
  /** `null` for an expiry, which no actor performed. */
  resolvedBy: Nullable(OpaqueId),
  /** Repeated so a consumer can tell which request this resolves. */
  argumentsFingerprint: Digest,
});

/** Immutable artifact metadata was recorded. */
export const ArtifactProducedPayload = payload({
  artifactId: OpaqueId,
  kind: Type.Union([
    Type.Literal("build"),
    Type.Literal("report"),
    Type.Literal("screenshot"),
    Type.Literal("package"),
    Type.Literal("source_bundle"),
  ]),
  contentDigest: Digest,
  sizeBytes: NonNegativeInteger,
  /** Source commit the artifact was produced from (INV-014). */
  sourceCommit: CommitSha,
});

/**
 * A provider confirmed a publication. This is a fact reported by the provider,
 * never a locally assumed success.
 */
export const ReleasePublishedPayload = payload({
  releaseId: OpaqueId,
  channel: Type.Union([
    Type.Literal("own_web"),
    Type.Literal("itch_io"),
    Type.Literal("steam"),
    Type.Literal("google_play"),
    Type.Literal("app_store"),
  ]),
  /** The provider's own identifier for the published thing. */
  providerReference: Reference,
  /** Digest of the artifact set that was published. */
  artifactDigest: Digest,
});

/** A run reached terminal success. */
export const RunCompletedPayload = payload({
  workItemId: OpaqueId,
  attempt: Attempt,
  durationMilliseconds: NonNegativeInteger,
});

/**
 * A run reached terminal failure.
 *
 * `failureCode` is a stable code, not a message. Provider and model error text
 * is untrusted input and often quotes the prompt or the credential that failed
 * (INV-008); the readable detail belongs to an access-controlled artifact.
 */
export const RunFailedPayload = payload({
  workItemId: OpaqueId,
  attempt: Attempt,
  failureCode: StableCode,
  /** Whether a new attempt could plausibly succeed. */
  retryable: Type.Boolean(),
});

/**
 * What an agent observed from outside the Control Plane is doing right now.
 *
 * The other payloads here record facts the Control Plane can evidence — a
 * digest, a path in its own sandbox, an approval it holds. This one does not
 * pretend to. It is what an integration can honestly say about a run it only
 * watches (ADR 0044): which kind of work is in progress, and the name of the
 * tool when there is one. No prompt, no answer text, no command line, and no
 * output travel with it, because none of that is a fact about the office and
 * all of it is content (INV-016).
 */
export const AgentActivityPayload = payload({
  activity: Type.Union([
    Type.Literal("starting"),
    Type.Literal("reasoning"),
    Type.Literal("responding"),
    Type.Literal("reading"),
    Type.Literal("editing"),
    Type.Literal("running_command"),
    Type.Literal("using_tool"),
    Type.Literal("waiting_for_approval"),
    Type.Literal("waiting_for_input"),
  ]),
  /** A tool's registered name, such as `Read`. Never its arguments. */
  tool: Nullable(Label),
});

/**
 * One short line of what an agent is thinking, as its tool flashes it.
 *
 * The heading of a reasoning summary, never the paragraph under it, cut to
 * forty characters on one line by the integration that saw it (ADR 0051).
 * Unlike {@link Label} it does come from a model, which is why it is bounded
 * this tightly and why nothing may treat it as a fact.
 */
export const ThoughtLine = Type.String({
  minLength: 1,
  maxLength: 40,
  pattern: "^[^\\r\\n]+$",
});

/**
 * A step an observed agent took: which kind of tool it reached for, and where.
 *
 * Like `agent.activity`, this is what an integration can honestly say about a
 * run it watches but does not execute, and it is not evidence that work
 * happened. It says more than `agent.activity` because the office now walks
 * people to the place that stands for the tool (ADR 0051): the MCP server a
 * tool belongs to, a path relative to the run's own workspace, and the short
 * heading of a thought. Arguments, command lines, output, answers and prompts
 * still never travel (INV-016).
 */
export const AgentObservedPayload = payload({
  activity: StepActivity(),
  /** A tool's registered name, such as `Read`. Never its arguments. */
  tool: Nullable(Label),
  /** The MCP server or plugin the tool belongs to, when it belongs to one. */
  server: Nullable(Label),
  /** What was read or edited, relative to the run's workspace. */
  path: Nullable(ProjectRelativePath),
  /** Only while thinking, and only when a heading was seen. */
  thought: Nullable(ThoughtLine),
});

/**
 * The same step as `agent.observed`, with the path named as people name their
 * files: Japanese, spaces and all (ADR 0055).
 *
 * A new type rather than a wider `path` on `agent.observed`, because a consumer
 * that validates `agent.observed` with its published schema would refuse such
 * a path. A consumer that does not know this type yet shows it as an unknown
 * activity, which is safe (INV-013).
 */
export const AgentSteppedPayload = payload({
  activity: StepActivity(),
  /** A tool's registered name, such as `Read`. Never its arguments. */
  tool: Nullable(Label),
  /** The MCP server or plugin the tool belongs to, when it belongs to one. */
  server: Nullable(Label),
  /** What was read or edited, relative to the run's workspace. */
  path: Nullable(WorkspacePath),
  /** Only while thinking, and only when a heading was seen. */
  thought: Nullable(ThoughtLine),
});

/** The kinds of step an observed agent takes (ADR 0051). */
function StepActivity() {
  return Type.Union([
    Type.Literal("thinking"),
    Type.Literal("responding"),
    Type.Literal("reading"),
    Type.Literal("editing"),
    Type.Literal("running_command"),
    Type.Literal("browsing_web"),
    Type.Literal("using_mcp"),
    Type.Literal("using_tool"),
    Type.Literal("waiting_for_approval"),
    Type.Literal("waiting_for_input"),
  ]);
}

/**
 * The registry that binds each event type to its payload schema.
 *
 * It is the only place an event type becomes "known". Adding a type without an
 * entry here leaves it undecodable, which the projection renders as a neutral
 * unknown activity rather than crashing on it.
 */
export const RUNTIME_EVENT_PAYLOAD_SCHEMAS = {
  "context.read": ContextReadPayload,
  "file.written": FileWrittenPayload,
  "command.started": CommandStartedPayload,
  "command.completed": CommandCompletedPayload,
  "build.started": BuildStartedPayload,
  "build.completed": BuildCompletedPayload,
  "approval.requested": ApprovalRequestedPayload,
  "approval.resolved": ApprovalResolvedPayload,
  "artifact.produced": ArtifactProducedPayload,
  "release.published": ReleasePublishedPayload,
  "run.completed": RunCompletedPayload,
  "run.failed": RunFailedPayload,
  "agent.activity": AgentActivityPayload,
  "agent.observed": AgentObservedPayload,
  "agent.stepped": AgentSteppedPayload,
} as const satisfies Record<string, TObject>;

export type RuntimeEventType = keyof typeof RUNTIME_EVENT_PAYLOAD_SCHEMAS;

export const RUNTIME_EVENT_TYPES = Object.freeze(
  Object.keys(RUNTIME_EVENT_PAYLOAD_SCHEMAS) as RuntimeEventType[],
);

export function isRuntimeEventType(value: unknown): value is RuntimeEventType {
  return (
    typeof value === "string" &&
    Object.hasOwn(RUNTIME_EVENT_PAYLOAD_SCHEMAS, value)
  );
}
