export { DomainError, isDomainError } from "./errors.ts";
export type { DomainErrorOptions } from "./errors.ts";
export { assertNever } from "./exhaustive.ts";

export {
  APPROVAL_DECISIONS,
  APPROVAL_AUDIT_ACTIONS,
  APPROVAL_STATES,
  approvalPlansMatch,
  canonicalApprovalPlan,
  consumeApproval,
  createApprovalPlan,
  createApprovalRequest,
  expireApproval,
  resolveApproval,
  revokeApproval,
} from "./approval.ts";
export type {
  ApprovalAuditAction,
  ApprovalAuditEntry,
  ApprovalDecision,
  ApprovalEventDraft,
  ApprovalEventSource,
  ApprovalFailure,
  ApprovalPlan,
  ApprovalPlanInput,
  ApprovalRequest,
  ApprovalRequestInput,
  ApprovalRepository,
  ApprovalState,
  ApprovalTransitionResult,
} from "./approval.ts";

export {
  isStateTransitionError,
  StateTransitionError,
} from "./state/errors.ts";
export {
  ACCOUNT_KINDS,
  ACCOUNT_ROLES,
  ROLE_KINDS,
  accountKey,
  accountRole,
  increasingSide,
  isAccountRole,
} from "./ledger/accounts.ts";
export type {
  AccountKind,
  AccountRef,
  AccountRole,
  EntrySide,
} from "./ledger/accounts.ts";
export {
  LEDGER_ERROR_CODES,
  LedgerError,
  TRANSACTION_KINDS,
  balanceOf,
  balances,
  companyBalances,
  postTransaction,
  reverseTransaction,
  validateTransaction,
} from "./ledger/journal.ts";
export type {
  CompanyBalances,
  DraftTransaction,
  JournalEntry,
  LedgerErrorCode,
  PostedTransaction,
  TransactionKind,
  TransactionSource,
} from "./ledger/journal.ts";
export {
  charge,
  earn,
  openingBalance,
  release,
  reserve,
  settle,
  topUpCleared,
  topUpPending,
} from "./ledger/postings.ts";
export { defineStateMachine } from "./state/machine.ts";
export type {
  StateEdge,
  StateEdges,
  StateMachine,
  StateMachineDefinition,
} from "./state/machine.ts";

export {
  COMPANY_STATES,
  COMPANY_TRANSITIONS,
  companyMayOperate,
  companyStateMachine,
  newCompany,
  transitionCompany,
} from "./state/company.ts";
export type {
  Company,
  CompanyState,
  CompanyTransition,
} from "./state/company.ts";

export {
  AGENCY_BILLING,
  AGENCY_STATES,
  AGENCY_TRANSITIONS,
  agencyMayBeCharged,
  agencyStateMachine,
  newAgency,
  transitionAgency,
} from "./state/agency.ts";
export type {
  Agency,
  AgencyBilling,
  AgencyState,
  AgencyTransition,
} from "./state/agency.ts";

export {
  EMPLOYEE_PROFILE_STATES,
  EMPLOYEE_PROFILE_TRANSITIONS,
  EMPLOYMENT_STATES,
  EMPLOYMENT_TRANSITIONS,
  employeeProfileStateMachine,
  employmentMayWork,
  employmentStateMachine,
  newEmployeeProfile,
  newEmployment,
  transitionEmployeeProfile,
  transitionEmployment,
} from "./state/employee.ts";
export type {
  EmployeeProfile,
  EmployeeProfileState,
  EmployeeProfileTransition,
  Employment,
  EmploymentState,
  EmploymentTransition,
} from "./state/employee.ts";

export {
  PROJECT_STATES,
  PROJECT_TRANSITIONS,
  newProject,
  projectMayAcceptWork,
  projectStateMachine,
  transitionProject,
} from "./state/project.ts";
export type {
  Project,
  ProjectState,
  ProjectTransition,
} from "./state/project.ts";

export {
  RUN_STATES,
  RUN_TRANSITIONS,
  isRunTerminal,
  newRun,
  retryRun,
  runStateMachine,
  transitionRun,
} from "./state/run.ts";
export type { Run, RunState, RunTransition } from "./state/run.ts";

export {
  WORK_ITEM_STATES,
  WORK_ITEM_TRANSITIONS,
  isWorkItemTerminal,
  newWorkItem,
  startWorkItemRun,
  transitionWorkItem,
  workItemStateMachine,
} from "./state/work-item.ts";
export type {
  StartWorkItemRunRequest,
  StartWorkItemRunResult,
  WorkItem,
  WorkItemState,
  WorkItemTransition,
} from "./state/work-item.ts";

export {
  DIGEST_ALGORITHMS,
  digest,
  digestAlgorithm,
  digestHex,
  digestOf,
  isDigest,
  sameDigest,
} from "./values/digest.ts";
export type { Digest, DigestAlgorithm } from "./values/digest.ts";

export {
  ID_KINDS,
  actorId,
  agencyId,
  approvalId,
  artifactId,
  causationId,
  commandId,
  companyId,
  correlationId,
  employeeId,
  employmentId,
  eventId,
  isIdentifierText,
  opaqueId,
  projectId,
  releaseId,
  runId,
  sameIdentifier,
  workItemId,
} from "./values/identifier.ts";
export type {
  ActorId,
  AgencyId,
  ApprovalId,
  ArtifactId,
  CausationId,
  CommandId,
  CompanyId,
  CorrelationId,
  EmployeeId,
  EmploymentId,
  EventId,
  IdKind,
  OpaqueId,
  ProjectId,
  ReleaseId,
  RunId,
  WorkItemId,
} from "./values/identifier.ts";

export {
  idempotencyKey,
  idempotencyKeyFromParts,
  idempotencyKeyParts,
  isIdempotencyKey,
} from "./values/idempotency-key.ts";
export type { IdempotencyKey } from "./values/idempotency-key.ts";

export {
  addMoney,
  compareMoney,
  currencyCode,
  fromMoneyWire,
  isMoney,
  isNegativeMoney,
  isZeroMoney,
  money,
  multiplyMoney,
  negateMoney,
  subtractMoney,
  sumMoney,
  toMoneyWire,
  zeroMoney,
} from "./values/money.ts";
export type { CurrencyCode, Money, MoneyWire } from "./values/money.ts";

export {
  FIRST_SEQUENCE,
  compareSequences,
  isImmediatelyAfter,
  isSequence,
  nextSequence,
  sequence,
} from "./values/sequence.ts";
export type { Sequence } from "./values/sequence.ts";

export {
  addMilliseconds,
  compareUtcTimestamps,
  isBefore,
  isUtcTimestamp,
  toEpochMilliseconds,
  utcTimestamp,
  utcTimestampFromEpochMilliseconds,
} from "./values/timestamp.ts";
export type { UtcTimestamp } from "./values/timestamp.ts";

export {
  HIRE_LOOK_DISTANCE,
  HIRE_LOOK_STOCK,
  HIRE_LOOK_STOCK_SIZE,
  LOOK_PART_SIZES,
  freeLook,
} from "./look-stock.ts";

export {
  AGENCIES,
  AGENCY_KINDS,
  CANDIDATE_NAMES,
  EMPLOYEE_STATES,
  LOCAL_MODEL_SERVERS,
  NAME_LIMIT,
  NO_TOKENS,
  TOOL_KINDS,
  TOOL_LABELS,
  addTokens,
  agencyOf,
  cleanName,
  drawCandidates,
  isAgencyKind,
  isOutside,
  isLocalAgency,
  isToolKind,
  toolAllowed,
} from "./company.ts";
export type {
  AgencyDefinition,
  AgencyKind,
  Billing,
  Candidate,
  HiredEmployee,
  EmployeeState,
  MemoryEntry,
  TokenTotals,
  ToolKind,
  Vendor,
} from "./company.ts";
export {
  MODEL_RATES,
  RATES_CHECKED,
  RATES_SOURCE,
  SUPPORTED_MODELS,
  costInCents,
  ratesFor,
} from "./model-rates.ts";
export type { ModelRates } from "./model-rates.ts";
