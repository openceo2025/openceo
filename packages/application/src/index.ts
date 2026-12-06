export {
  authorizeCommand,
  CAPABILITIES,
  COMMAND_CAPABILITIES,
  createAuthorizationPolicy,
  createInMemoryAuthorizationPolicy,
  createInMemoryMembershipDirectory,
  createMembershipRecord,
  denyAuthorizationPolicy,
  EVENT_SUBSCRIPTION_CAPABILITY,
  RESOURCE_KINDS,
  ROLES,
} from "./authorization.ts";
export type {
  AuthorizationDecision,
  AuthorizationFailure,
  AuthorizationPolicy,
  AuthorizationRequest,
  AuthorizationResource,
  CapabilityGrant,
  CapabilityScope,
  Capability,
  EventSubscriptionRequest,
  MembershipDirectory,
  MembershipLookup,
  MembershipRecord,
  Principal,
  ResourceKind,
  Role,
} from "./authorization.ts";

export { authorizationFailure, commandFailure } from "./errors.ts";
export type { FailureOptions } from "./errors.ts";

export { approvalPlanFingerprint } from "./approval-fingerprint.ts";
export {
  ApprovalService,
  InMemoryApprovalRepository,
} from "./approval-service.ts";
export type {
  ApprovalConsumeCommand,
  ApprovalDecisionCommand,
  ApprovalEventContext,
  ApprovalRequestCommand,
  ApprovalRevokeCommand,
  ApprovalServiceOptions,
  ApprovalServiceResult,
} from "./approval-service.ts";

export { systemClock } from "./ports/clock.ts";
export type { Clock } from "./ports/clock.ts";

export { IDENTIFIER_KINDS } from "./ports/identifiers.ts";
export type { IdentifierFactory, IdentifierKind } from "./ports/identifiers.ts";

export { ProjectEventStream, EventStreamSession } from "./event-stream.ts";
export type {
  ConsumerDelivery,
  EventStreamFrame,
  EventStreamIdentity,
  EventStreamOpenRequest,
  EventStreamOpenResult,
  EventStreamSessionOptions,
  EventStreamStore,
  EventStreamTarget,
  ProjectScopedEvent,
} from "./event-stream.ts";

export type {
  CommandGateway,
  CommandSubmission,
} from "./ports/command-gateway.ts";

export {
  commandFingerprint,
  InMemoryCommandService,
} from "./command-service.ts";
export type {
  CommandServiceOptions,
  RecordedCommand,
} from "./command-service.ts";
export { InMemoryLedgerStore } from "./ledger-memory.ts";
export {
  LEDGER_CAPABILITY,
  LEDGER_REFUSALS,
  LedgerService,
} from "./ledger-service.ts";
export type {
  LedgerRefusal,
  LedgerServiceOptions,
  LedgerStore,
  PostResult,
} from "./ledger-service.ts";
