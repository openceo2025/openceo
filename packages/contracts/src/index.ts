export { ContractError, isContractError } from "./errors.ts";
export {
  assertSupportedSchemaVersion,
  CONTRACT_NAMES,
  CONTRACT_SCHEMA_VERSIONS,
  isSupportedSchemaVersion,
  supportedSchemaVersions,
} from "./schema-version.ts";
export type { ContractName } from "./schema-version.ts";

export {
  AggregateType,
  Attempt,
  CommitSha,
  Digest,
  IdempotencyKey,
  JsonPointer,
  Label,
  Money,
  NamespacedName,
  NonNegativeInteger,
  Nullable,
  OpaqueId,
  ProjectRelativePath,
  Reference,
  Sequence,
  StableCode,
  TraceId,
  UtcTimestamp,
  WorkspacePath,
} from "./schema/primitives.ts";

export { GENERATED_CONTRACT_FILES } from "./schema/files.ts";
export type { GeneratedFile } from "./schema/files.ts";

export { validateAgainst } from "./schema/validate.ts";
export type { ValidationResult } from "./schema/validate.ts";

export {
  AGENT_EMITTABLE_EVENT_TYPES,
  AGENT_TOOL_NAMES,
  AGENT_TOOL_SCHEMAS,
  FinishArguments,
  isAgentEmittableEventType,
  isAgentToolName,
  ReadContextArguments,
  RunCommandArguments,
  WriteFileArguments,
} from "./agent/tools.ts";
export type { AgentEmittableEventType, AgentToolName } from "./agent/tools.ts";

export {
  RUNTIME_EVENT_SOURCES,
  RUNTIME_EVENT_VISIBILITIES,
  RuntimeEventEnvelopeSchema,
} from "./events/envelope.ts";
export type {
  RuntimeEventEnvelope,
  RuntimeEventSource,
  RuntimeEventVisibility,
} from "./events/envelope.ts";

export {
  AgentActivityPayload,
  AgentObservedPayload,
  AgentSteppedPayload,
  ApprovalRequestedPayload,
  ApprovalResolvedPayload,
  ArtifactProducedPayload,
  BuildCompletedPayload,
  BuildStartedPayload,
  CommandCompletedPayload,
  CommandStartedPayload,
  ContextReadPayload,
  FileWrittenPayload,
  isRuntimeEventType,
  ReleasePublishedPayload,
  RUNTIME_EVENT_PAYLOAD_SCHEMAS,
  RUNTIME_EVENT_TYPES,
  RunCompletedPayload,
  RunFailedPayload,
  ThoughtLine,
} from "./events/payloads.ts";
export type { RuntimeEventType } from "./events/payloads.ts";

export {
  decodeRuntimeEvent,
  isRuntimeEventOf,
  parseRuntimeEvent,
} from "./events/decode.ts";
export type {
  RuntimeEvent,
  RuntimeEventDecoding,
  RuntimeEventDiagnostic,
  RuntimeEventOf,
} from "./events/decode.ts";

export {
  missingExampleEventTypes,
  RUNTIME_EVENT_EXAMPLES,
} from "./events/examples.ts";
export type { RuntimeEventExample } from "./events/examples.ts";

export {
  COMMAND_ACTOR_KINDS,
  CommandEnvelopeSchema,
} from "./commands/envelope.ts";
export type {
  CommandActor,
  CommandActorKind,
  CommandEnvelope,
} from "./commands/envelope.ts";

export {
  AcceptWorkItemPayload,
  CancelWorkItemPayload,
  COMMAND_PAYLOAD_SCHEMAS,
  COMMAND_TYPES,
  CreateWorkItemPayload,
  isCommandType,
  MarkWorkItemReadyPayload,
  StartWorkItemPayload,
  UnblockWorkItemPayload,
} from "./commands/payloads.ts";
export type { CommandType } from "./commands/payloads.ts";

export {
  COMMAND_ERROR_CODES,
  CommandErrorSchema,
  toPublicCommandError,
} from "./commands/errors.ts";
export type {
  CommandError,
  CommandErrorCode,
  InternalCommandDiagnostic,
} from "./commands/errors.ts";

export {
  CommandResultEnvelopeSchema,
  isCommandAccepted,
} from "./commands/results.ts";
export type {
  CommandAccepted,
  CommandOutcome,
  CommandRejected,
  CommandResultEnvelope,
} from "./commands/results.ts";

export {
  decodeCommand,
  isCommandOf,
  parseCommand,
  parseCommandResult,
} from "./commands/decode.ts";
export type { Command, CommandDecoding, CommandOf } from "./commands/decode.ts";

export {
  COMMAND_EXAMPLES,
  COMMAND_RESULT_EXAMPLES,
  missingExampleCommandTypes,
} from "./commands/examples.ts";
export type {
  CommandExample,
  CommandResultExample,
} from "./commands/examples.ts";
