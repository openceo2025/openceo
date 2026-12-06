export { LOCAL_DATABASE_OPTIONS, openDatabase } from "./connection.ts";
export type {
  Database,
  DatabaseConnection,
  DatabaseConnectionOptions,
  DatabaseHandle,
  DatabaseExecutor,
  DatabaseTransaction,
} from "./connection.ts";

export { companyScope, membershipScope, projectScope } from "./scope.ts";
export type { CompanyScope, MembershipScope, ProjectScope } from "./scope.ts";

export { createRepositories, withDatabaseTransaction } from "./repositories.ts";
export type {
  CompanyRepository,
  ApprovalRepository,
  MembershipRepository,
  ProjectRepository,
  Repositories,
  RunRepository,
  WorkItemRepository,
} from "./repositories.ts";

export { createDurableRepositories } from "./event-repositories.ts";
export { createActivityExecutionRepository } from "./activity-repositories.ts";
export type {
  ClaimedOutboxMessage,
  ConsumerDelivery,
  ConsumerRepository,
  EventStream,
  IdempotencyRecordInput,
  IdempotencyRepository,
  IdempotencyResolution,
  OutboxClaimRequest,
  OutboxRepository,
  OutboxRetryInput,
  RuntimeEventDraft,
  RuntimeEventRepository,
} from "./event-repositories.ts";
export type {
  ActivityExecutionRecord,
  ActivityExecutionRepository,
} from "./activity-repositories.ts";

export {
  companyState,
  companies,
  aggregateStreams,
  approvalAuditAction,
  approvalAudits,
  approvalState,
  approvalRequests,
  consumerCursors,
  consumerEventReceipts,
  employeeProfileState,
  employeeProfiles,
  agencies,
  agencyBilling,
  agencyState,
  employments,
  employmentState,
  idempotencyRecords,
  ledgerAccountRole,
  ledgerEntries,
  ledgerEntrySide,
  ledgerTransactionKind,
  ledgerTransactions,
  membershipCapabilities,
  memberships,
  outboxMessages,
  projectState,
  projects,
  runState,
  runs,
  runtimeEvents,
  activityExecutions,
  workItemState,
  workItems,
} from "./schema.ts";
export type {
  AggregateStreamRow,
  LedgerEntryRow,
  LedgerTransactionRow,
  NewLedgerEntry,
  NewLedgerTransaction,
  ApprovalAuditRow,
  ApprovalRequestRow,
  ConsumerCursorRow,
  ConsumerEventReceiptRow,
  CompanyRow,
  EmployeeProfileRow,
  EmploymentRow,
  MembershipCapabilityRow,
  MembershipRow,
  NewCompany,
  NewAggregateStream,
  NewApprovalAudit,
  NewApprovalRequest,
  NewConsumerCursor,
  NewConsumerEventReceipt,
  NewEmployeeProfile,
  NewEmployment,
  NewMembership,
  NewMembershipCapability,
  NewIdempotencyRecord,
  NewOutboxMessage,
  NewProject,
  NewRun,
  NewWorkItem,
  NewRuntimeEvent,
  OutboxMessageRow,
  ProjectRow,
  RunRow,
  RuntimeEventRow,
  WorkItemRow,
  IdempotencyRecordRow,
  ActivityExecutionRow,
  NewActivityExecution,
} from "./schema.ts";
export { createLedgerRepository } from "./ledger-repository.ts";
export type { LedgerRepository } from "./ledger-repository.ts";
