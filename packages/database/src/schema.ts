import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
} from "drizzle-orm/pg-core";

/**
 * These enums mirror the state machines in @openceo/domain. The database
 * rejects a state that the domain does not know instead of storing a value
 * that a later projection would have to guess about.
 */
export const companyState = pgEnum("company_state", [
  "active",
  "suspended",
  "closed",
]);

export const projectState = pgEnum("project_state", [
  "draft",
  "active",
  "paused",
  "archived",
]);

export const employeeProfileState = pgEnum("employee_profile_state", [
  "draft",
  "available",
  "retired",
]);

export const agencyState = pgEnum("agency_state", [
  "active",
  "suspended",
  "ended",
]);

export const agencyBilling = pgEnum("agency_billing", ["monthly", "metered"]);

export const employmentState = pgEnum("employment_state", [
  "offered",
  "active",
  "suspended",
  "ended",
]);

export const workItemState = pgEnum("work_item_state", [
  "draft",
  "ready",
  "running",
  "waiting_approval",
  "verifying",
  "blocked",
  "done",
  "failed",
  "cancelled",
]);

export const runState = pgEnum("run_state", [
  "queued",
  "provisioning",
  "active",
  "awaiting_approval",
  "verifying",
  "completed",
  "failed",
  "cancelled",
  "timed_out",
]);

export const approvalState = pgEnum("approval_state", [
  "requested",
  "approved",
  "consumed",
  "rejected",
  "expired",
  "revoked",
]);

export const ledgerAccountRole = pgEnum("ledger_account_role", [
  "credits_available",
  "credits_reserved",
  "credits_pending",
  "credits_withdrawable",
  "platform_liability",
  "provider_expense",
  "platform_revenue",
  "opening_balance",
]);

export const ledgerEntrySide = pgEnum("ledger_entry_side", ["debit", "credit"]);

export const ledgerTransactionKind = pgEnum("ledger_transaction_kind", [
  "opening",
  "top_up_pending",
  "top_up_cleared",
  "reserve",
  "release",
  "charge",
  "earn",
  "settle",
  "reversal",
]);

export const approvalAuditAction = pgEnum("approval_audit_action", [
  "requested",
  "approved",
  "rejected",
  "expired",
  "revoked",
  "consumed",
  "duplicate",
  "fingerprint_mismatch",
  "unauthorized",
]);

const createdAt = () =>
  timestamp("created_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow();

const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true, mode: "date" })
    .notNull()
    .defaultNow();

/** A tenant and economic boundary. */
export const companies = pgTable("companies", {
  id: text("id").primaryKey(),
  state: companyState("state").notNull().default("active"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/** A human identity's membership in exactly one company scope. */
export const memberships = pgTable(
  "memberships",
  {
    companyId: text("company_id").notNull(),
    actorId: text("actor_id").notNull(),
    role: text("role").notNull().default("member"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.companyId, table.actorId],
      name: "memberships_pkey",
    }),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "memberships_company_id_fkey",
    }),
  ],
);

/**
 * Capabilities are rows, not a JSONB blob. A later authorization service can
 * query the company/actor pair and its explicit grants without treating a
 * document field, ltree path, or vector result as authority.
 */
export const membershipCapabilities = pgTable(
  "membership_capabilities",
  {
    companyId: text("company_id").notNull(),
    actorId: text("actor_id").notNull(),
    capability: text("capability").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.companyId, table.actorId, table.capability],
      name: "membership_capabilities_pkey",
    }),
    foreignKey({
      columns: [table.companyId, table.actorId],
      foreignColumns: [memberships.companyId, memberships.actorId],
      name: "membership_capabilities_membership_fkey",
    }),
    check(
      "membership_capabilities_nonempty",
      sql`length(trim(${table.capability})) > 0`,
    ),
  ],
);

/** A product and work boundary inside one company. */
export const projects = pgTable(
  "projects",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    state: projectState("state").notNull().default("draft"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("projects_company_id_id_unique").on(table.companyId, table.id),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "projects_company_id_fkey",
    }),
  ],
);

/** A provider-neutral employee persona. It is intentionally company-neutral. */
export const employeeProfiles = pgTable("employee_profiles", {
  id: text("id").primaryKey(),
  state: employeeProfileState("state").notNull().default("draft"),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

/**
 * One contract a company holds with a provider: the 派遣元 that pays for an
 * employment (ADR 0038, ADR 0040).
 *
 * There is deliberately no uniqueness on provider and plan. A second Claude Pro
 * on another account is a second contract, with its own billing, and `label` is
 * what tells a person which is which.
 */
export const agencies = pgTable(
  "agencies",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    provider: text("provider").notNull(),
    plan: text("plan").notNull(),
    label: text("label").notNull(),
    billing: agencyBilling("billing").notNull(),
    state: agencyState("state").notNull().default("active"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("agencies_company_id_id_unique").on(table.companyId, table.id),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "agencies_company_id_fkey",
    }),
  ],
);

/** A company-scoped assignment of an employee persona. */
export const employments = pgTable(
  "employments",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    employeeId: text("employee_id").notNull(),
    /** Who pays. Required: an employment nobody pays for has no meaning. */
    agencyId: text("agency_id").notNull(),
    state: employmentState("state").notNull().default("offered"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    // The same persona may be hired again through a different contract, and
    // then it is a second person in the office. Twice through the same one is
    // still one hire (ADR 0040).
    unique("employments_company_employee_agency_unique").on(
      table.companyId,
      table.employeeId,
      table.agencyId,
    ),
    foreignKey({
      columns: [table.agencyId],
      foreignColumns: [agencies.id],
      name: "employments_agency_id_fkey",
    }),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "employments_company_id_fkey",
    }),
    foreignKey({
      columns: [table.employeeId],
      foreignColumns: [employeeProfiles.id],
      name: "employments_employee_id_fkey",
    }),
  ],
);

/** A reviewable unit of work belonging to exactly one company/project pair. */
export const workItems = pgTable(
  "work_items",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    projectId: text("project_id").notNull(),
    state: workItemState("state").notNull().default("draft"),
    currentRunId: text("current_run_id"),
    startIdempotencyKey: text("start_idempotency_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("work_items_company_project_id_unique").on(
      table.companyId,
      table.projectId,
      table.id,
    ),
    foreignKey({
      columns: [table.companyId, table.projectId],
      foreignColumns: [projects.companyId, projects.id],
      name: "work_items_company_project_fkey",
    }),
    check(
      "work_items_run_fields_pair",
      sql`(${table.currentRunId} is null) = (${table.startIdempotencyKey} is null)`,
    ),
  ],
);

/** One durable execution attempt for one work item. */
export const runs = pgTable(
  "runs",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    projectId: text("project_id").notNull(),
    workItemId: text("work_item_id").notNull(),
    attempt: integer("attempt").notNull().default(1),
    state: runState("state").notNull().default("queued"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("runs_work_item_attempt_unique").on(table.workItemId, table.attempt),
    foreignKey({
      columns: [table.companyId, table.projectId, table.workItemId],
      foreignColumns: [workItems.companyId, workItems.projectId, workItems.id],
      name: "runs_company_project_work_item_fkey",
    }),
    check("runs_attempt_positive", sql`${table.attempt} > 0`),
  ],
);

/** One exact, single-use side-effect authorization. */
export const approvalRequests = pgTable(
  "approval_requests",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    projectId: text("project_id").notNull(),
    runId: text("run_id").notNull(),
    operation: text("operation").notNull(),
    target: text("target").notNull(),
    argumentsFingerprint: text("arguments_fingerprint").notNull(),
    artifactDigest: text("artifact_digest"),
    maximumCostMinorUnits: text("maximum_cost_minor_units"),
    maximumCostCurrency: text("maximum_cost_currency"),
    expiresAt: timestamp("expires_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    planFingerprint: text("plan_fingerprint").notNull(),
    requesterId: text("requester_id").notNull(),
    requestedAt: timestamp("requested_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    state: approvalState("state").notNull().default("requested"),
    approverId: text("approver_id"),
    resolvedAt: timestamp("resolved_at", {
      withTimezone: true,
      mode: "date",
    }),
    consumedBy: text("consumed_by"),
    consumedAt: timestamp("consumed_at", {
      withTimezone: true,
      mode: "date",
    }),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    unique("approval_requests_company_id_id_unique").on(
      table.companyId,
      table.id,
    ),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "approval_requests_company_id_fkey",
    }),
    foreignKey({
      columns: [table.companyId, table.projectId],
      foreignColumns: [projects.companyId, projects.id],
      name: "approval_requests_company_project_fkey",
    }),
    foreignKey({
      columns: [table.runId],
      foreignColumns: [runs.id],
      name: "approval_requests_run_id_fkey",
    }),
    check(
      "approval_requests_cost_fields_pair",
      sql`(${table.maximumCostMinorUnits} is null) = (${table.maximumCostCurrency} is null)`,
    ),
    check(
      "approval_requests_cost_nonnegative",
      sql`${table.maximumCostMinorUnits} is null or ${table.maximumCostMinorUnits} ~ '^(0|[1-9][0-9]*)$'`,
    ),
    check(
      "approval_requests_operation_nonempty",
      sql`length(trim(${table.operation})) > 0`,
    ),
    check(
      "approval_requests_target_nonempty",
      sql`length(trim(${table.target})) > 0`,
    ),
  ],
);

/** Append-only evidence for requested, attempted, and consumed decisions. */
export const approvalAudits = pgTable(
  "approval_audits",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    approvalId: text("approval_id").notNull(),
    action: approvalAuditAction("action").notNull(),
    actorId: text("actor_id"),
    planFingerprint: text("plan_fingerprint").notNull(),
    occurredAt: timestamp("occurred_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    reason: text("reason"),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.companyId, table.approvalId],
      foreignColumns: [approvalRequests.companyId, approvalRequests.id],
      name: "approval_audits_approval_fkey",
    }),
    index("approval_audits_scope_idx").on(
      table.companyId,
      table.approvalId,
      table.occurredAt,
    ),
  ],
);

/** One locked counter row per ordered runtime-event aggregate stream. */
export const aggregateStreams = pgTable(
  "aggregate_streams",
  {
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    lastSequence: integer("last_sequence").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.aggregateType, table.aggregateId],
      name: "aggregate_streams_pkey",
    }),
    check(
      "aggregate_streams_last_sequence_nonnegative",
      sql`${table.lastSequence} >= 0`,
    ),
  ],
);

/** The durable, versioned fact that the projection and outbox both reference. */
export const runtimeEvents = pgTable(
  "runtime_events",
  {
    eventId: text("event_id").primaryKey(),
    schemaVersion: integer("schema_version").notNull(),
    eventType: text("event_type").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    sequence: integer("sequence").notNull(),
    occurredAt: timestamp("occurred_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    recordedAt: timestamp("recorded_at", {
      withTimezone: true,
      mode: "date",
    }).notNull(),
    correlationId: text("correlation_id").notNull(),
    causationId: text("causation_id").notNull(),
    traceId: text("trace_id").notNull(),
    source: text("source").notNull(),
    /** The employment the work is attributed to. Null when nobody's doing. */
    employmentId: text("employment_id"),
    visibility: text("visibility").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("runtime_events_aggregate_sequence_unique").on(
      table.aggregateType,
      table.aggregateId,
      table.sequence,
    ),
    index("runtime_events_aggregate_sequence_idx").on(
      table.aggregateType,
      table.aggregateId,
      table.sequence,
    ),
    check(
      "runtime_events_schema_version_positive",
      sql`${table.schemaVersion} > 0`,
    ),
    check("runtime_events_sequence_positive", sql`${table.sequence} > 0`),
  ],
);

/** Publication intent; a publisher may claim and retry it without losing the fact. */
export const outboxMessages = pgTable(
  "outbox_messages",
  {
    eventId: text("event_id").primaryKey(),
    availableAt: timestamp("available_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
    attemptCount: integer("attempt_count").notNull().default(0),
    claimToken: text("claim_token"),
    claimExpiresAt: timestamp("claim_expires_at", {
      withTimezone: true,
      mode: "date",
    }),
    publishedAt: timestamp("published_at", {
      withTimezone: true,
      mode: "date",
    }),
    lastErrorCode: text("last_error_code"),
    createdAt: createdAt(),
  },
  (table) => [
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [runtimeEvents.eventId],
      name: "outbox_messages_event_id_fkey",
    }),
    index("outbox_messages_ready_idx").on(
      table.publishedAt,
      table.availableAt,
      table.claimExpiresAt,
    ),
    check(
      "outbox_messages_attempt_count_nonnegative",
      sql`${table.attemptCount} >= 0`,
    ),
    check(
      "outbox_messages_claim_fields_pair",
      sql`(${table.claimToken} is null) = (${table.claimExpiresAt} is null)`,
    ),
    check(
      "outbox_messages_last_error_code_bounded",
      sql`${table.lastErrorCode} is null or length(${table.lastErrorCode}) <= 128`,
    ),
  ],
);

/** Highest contiguous sequence acknowledged by one consumer for one aggregate. */
export const consumerCursors = pgTable(
  "consumer_cursors",
  {
    consumerId: text("consumer_id").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    sequence: integer("sequence").notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.consumerId, table.aggregateType, table.aggregateId],
      name: "consumer_cursors_pkey",
    }),
    check("consumer_cursors_sequence_nonnegative", sql`${table.sequence} >= 0`),
  ],
);

/** Consumer-side event receipts used for at-least-once deduplication. */
export const consumerEventReceipts = pgTable(
  "consumer_event_receipts",
  {
    consumerId: text("consumer_id").notNull(),
    eventId: text("event_id").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    sequence: integer("sequence").notNull(),
    processedAt: timestamp("processed_at", {
      withTimezone: true,
      mode: "date",
    })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      columns: [table.consumerId, table.eventId],
      name: "consumer_event_receipts_pkey",
    }),
    unique("consumer_event_receipts_stream_sequence_unique").on(
      table.consumerId,
      table.aggregateType,
      table.aggregateId,
      table.sequence,
    ),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [runtimeEvents.eventId],
      name: "consumer_event_receipts_event_id_fkey",
    }),
    check(
      "consumer_event_receipts_sequence_positive",
      sql`${table.sequence} > 0`,
    ),
  ],
);

/** Durable command/operation retry identity, scoped to one company. */
export const idempotencyRecords = pgTable(
  "idempotency_records",
  {
    companyId: text("company_id").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    fingerprint: text("fingerprint").notNull(),
    aggregateType: text("aggregate_type").notNull(),
    aggregateId: text("aggregate_id").notNull(),
    sequence: integer("sequence"),
    eventId: text("event_id"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (table) => [
    primaryKey({
      columns: [table.companyId, table.idempotencyKey],
      name: "idempotency_records_pkey",
    }),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "idempotency_records_company_id_fkey",
    }),
    foreignKey({
      columns: [table.eventId],
      foreignColumns: [runtimeEvents.eventId],
      name: "idempotency_records_event_id_fkey",
    }),
    check(
      "idempotency_records_sequence_positive",
      sql`${table.sequence} is null or ${table.sequence} > 0`,
    ),
  ],
);

/** Durable result ledger for retry-safe local/worker Activity effects. */
export const activityExecutions = pgTable(
  "activity_executions",
  {
    activityKey: text("activity_key").primaryKey(),
    requestFingerprint: text("request_fingerprint").notNull(),
    companyId: text("company_id").notNull(),
    projectId: text("project_id").notNull(),
    runId: text("run_id").notNull(),
    activity: text("activity").notNull(),
    attempt: integer("attempt").notNull(),
    outcome: jsonb("outcome").$type<Record<string, unknown>>().notNull(),
    events: jsonb("events")
      .$type<readonly Record<string, unknown>[]>()
      .notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    check("activity_executions_attempt_positive", sql`${table.attempt} > 0`),
    check(
      "activity_executions_key_nonempty",
      sql`length(trim(${table.activityKey})) > 0`,
    ),
  ],
);

/**
 * One posted journal transaction.
 *
 * Append-only. There is no update path and no delete path: a correction is a
 * second transaction whose `reverses` names this one, so the record of a
 * mistake outlives the mistake (INV-011).
 *
 * `reference` is the idempotency key, unique per company. A resend of the same
 * charge carries the same reference and is refused by the index rather than
 * posted twice — which is what makes "at most once" a property of the database
 * rather than of whichever caller remembered to check first (INV-006).
 */
export const ledgerTransactions = pgTable(
  "ledger_transactions",
  {
    id: text("id").primaryKey(),
    companyId: text("company_id").notNull(),
    kind: ledgerTransactionKind("kind").notNull(),
    /** ISO 4217. One currency per transaction; entries may not mix. */
    currency: text("currency").notNull(),
    reference: text("reference").notNull(),
    actorId: text("actor_id").notNull(),
    correlationId: text("correlation_id").notNull(),
    approvalId: text("approval_id"),
    runId: text("run_id"),
    /** Set only on a reversal, and required on one. */
    reverses: text("reverses"),
    postedAt: timestamp("posted_at", {
      withTimezone: true,
      mode: "string",
    }).notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    unique("ledger_transactions_company_reference_unique").on(
      table.companyId,
      table.reference,
    ),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "ledger_transactions_company_id_fkey",
    }),
    foreignKey({
      columns: [table.reverses],
      foreignColumns: [table.id],
      name: "ledger_transactions_reverses_fkey",
    }),
    check(
      "ledger_transactions_currency_iso",
      sql`${table.currency} ~ '^[A-Z]{3}$'`,
    ),
    // A reversal names what it reverses, and nothing else may claim to.
    check(
      "ledger_transactions_reversal_linked",
      sql`(${table.kind} = 'reversal') = (${table.reverses} IS NOT NULL)`,
    ),
    // Nothing reverses itself; that would be a transaction that undoes itself
    // and still counts.
    check(
      "ledger_transactions_reverses_other",
      sql`${table.reverses} IS NULL OR ${table.reverses} <> ${table.id}`,
    ),
    index("ledger_transactions_company_posted_at_idx").on(
      table.companyId,
      table.postedAt,
    ),
  ],
);

/**
 * One line of a transaction.
 *
 * The amount is a bare integer of minor units, held as `numeric(38, 0)`: no
 * floating point anywhere near money, and a range wide enough that a total can
 * never silently wrap (INV-011). Direction is `side`; the amount is always
 * positive, so every movement has exactly one spelling.
 *
 * There is no balance column on any table. A balance is the sum of these rows,
 * derived when it is asked for. A stored balance is a second source of truth
 * that drifts under concurrency and then has to be believed over the entries
 * that produced it.
 */
export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    transactionId: text("transaction_id").notNull(),
    /** Position within the transaction, so a line has a stable identity. */
    position: integer("position").notNull(),
    companyId: text("company_id").notNull(),
    role: ledgerAccountRole("role").notNull(),
    currency: text("currency").notNull(),
    side: ledgerEntrySide("side").notNull(),
    amountMinorUnits: numeric("amount_minor_units", {
      precision: 38,
      scale: 0,
    }).notNull(),
    /** A stable code, never text a person or a model wrote (INV-016). */
    reason: text("reason").notNull(),
    createdAt: createdAt(),
  },
  (table) => [
    primaryKey({
      name: "ledger_entries_pkey",
      columns: [table.transactionId, table.position],
    }),
    foreignKey({
      columns: [table.transactionId],
      foreignColumns: [ledgerTransactions.id],
      name: "ledger_entries_transaction_id_fkey",
    }),
    foreignKey({
      columns: [table.companyId],
      foreignColumns: [companies.id],
      name: "ledger_entries_company_id_fkey",
    }),
    check("ledger_entries_amount_positive", sql`${table.amountMinorUnits} > 0`),
    check("ledger_entries_currency_iso", sql`${table.currency} ~ '^[A-Z]{3}$'`),
    check("ledger_entries_position_non_negative", sql`${table.position} >= 0`),
    index("ledger_entries_account_idx").on(
      table.companyId,
      table.role,
      table.currency,
    ),
  ],
);

export type CompanyRow = typeof companies.$inferSelect;
export type NewCompany = typeof companies.$inferInsert;
export type MembershipRow = typeof memberships.$inferSelect;
export type NewMembership = typeof memberships.$inferInsert;
export type MembershipCapabilityRow =
  typeof membershipCapabilities.$inferSelect;
export type NewMembershipCapability =
  typeof membershipCapabilities.$inferInsert;
export type ProjectRow = typeof projects.$inferSelect;
export type NewProject = typeof projects.$inferInsert;
export type EmployeeProfileRow = typeof employeeProfiles.$inferSelect;
export type NewEmployeeProfile = typeof employeeProfiles.$inferInsert;
export type EmploymentRow = typeof employments.$inferSelect;
export type NewEmployment = typeof employments.$inferInsert;
export type WorkItemRow = typeof workItems.$inferSelect;
export type NewWorkItem = typeof workItems.$inferInsert;
export type RunRow = typeof runs.$inferSelect;
export type NewRun = typeof runs.$inferInsert;
export type ApprovalRequestRow = typeof approvalRequests.$inferSelect;
export type NewApprovalRequest = typeof approvalRequests.$inferInsert;
export type ApprovalAuditRow = typeof approvalAudits.$inferSelect;
export type NewApprovalAudit = typeof approvalAudits.$inferInsert;
export type AggregateStreamRow = typeof aggregateStreams.$inferSelect;
export type NewAggregateStream = typeof aggregateStreams.$inferInsert;
export type RuntimeEventRow = typeof runtimeEvents.$inferSelect;
export type NewRuntimeEvent = typeof runtimeEvents.$inferInsert;
export type OutboxMessageRow = typeof outboxMessages.$inferSelect;
export type NewOutboxMessage = typeof outboxMessages.$inferInsert;
export type ConsumerCursorRow = typeof consumerCursors.$inferSelect;
export type NewConsumerCursor = typeof consumerCursors.$inferInsert;
export type ConsumerEventReceiptRow = typeof consumerEventReceipts.$inferSelect;
export type NewConsumerEventReceipt = typeof consumerEventReceipts.$inferInsert;
export type IdempotencyRecordRow = typeof idempotencyRecords.$inferSelect;
export type NewIdempotencyRecord = typeof idempotencyRecords.$inferInsert;
export type ActivityExecutionRow = typeof activityExecutions.$inferSelect;
export type NewActivityExecution = typeof activityExecutions.$inferInsert;
export type LedgerTransactionRow = typeof ledgerTransactions.$inferSelect;
export type NewLedgerTransaction = typeof ledgerTransactions.$inferInsert;
export type LedgerEntryRow = typeof ledgerEntries.$inferSelect;
export type NewLedgerEntry = typeof ledgerEntries.$inferInsert;
