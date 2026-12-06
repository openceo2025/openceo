import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import {
  decodeRuntimeEvent,
  type RuntimeEventEnvelope,
} from "@openceo/contracts";
import { isIdempotencyKey } from "@openceo/domain";
import type { CompanyId, IdempotencyKey } from "@openceo/domain";
import type { DatabaseExecutor } from "./connection.ts";
import type { CompanyScope } from "./scope.ts";
import {
  aggregateStreams,
  consumerEventReceipts,
  consumerCursors,
  idempotencyRecords,
  outboxMessages,
  runtimeEvents,
} from "./schema.ts";
import type {
  ConsumerCursorRow,
  IdempotencyRecordRow,
  RuntimeEventRow,
} from "./schema.ts";

/** A runtime event before the storage-owned aggregate sequence is assigned. */
export type RuntimeEventDraft = Omit<RuntimeEventEnvelope, "sequence">;

export interface EventStream {
  readonly aggregateType: string;
  readonly aggregateId: string;
}

export interface RuntimeEventRepository {
  /** Appends the event and its outbox row in one transaction. */
  append(input: RuntimeEventDraft): Promise<RuntimeEventEnvelope>;
  find(eventId: string): Promise<RuntimeEventEnvelope | null>;
  replay(
    stream: EventStream,
    afterSequence?: number,
    limit?: number,
  ): Promise<RuntimeEventEnvelope[]>;
}

export interface OutboxClaimRequest {
  readonly claimToken: string;
  readonly now: Date;
  readonly leaseUntil: Date;
  readonly limit?: number;
}

export interface ClaimedOutboxMessage {
  readonly event: RuntimeEventEnvelope;
  readonly eventId: string;
  readonly attemptCount: number;
  readonly claimToken: string;
  readonly claimExpiresAt: Date;
}

export interface OutboxRetryInput {
  readonly availableAt: Date;
  /** A bounded stable code; provider error text never belongs here. */
  readonly errorCode: string | null;
}

export interface OutboxRepository {
  pendingCount(): Promise<number>;
  claimBatch(input: OutboxClaimRequest): Promise<ClaimedOutboxMessage[]>;
  markPublished(eventId: string, claimToken: string): Promise<boolean>;
  retry(
    eventId: string,
    claimToken: string,
    input: OutboxRetryInput,
  ): Promise<boolean>;
}

export type ConsumerDelivery =
  | {
      readonly kind: "accepted";
      readonly cursor: number;
    }
  | {
      readonly kind: "duplicate";
      readonly cursor: number;
    }
  | {
      readonly kind: "gap";
      readonly cursor: number;
      readonly expectedSequence: number;
    };

export interface ConsumerRepository {
  getCursor(consumerId: string, stream: EventStream): Promise<number>;
  deliver(
    consumerId: string,
    event: RuntimeEventEnvelope,
  ): Promise<ConsumerDelivery>;
  replay(
    consumerId: string,
    stream: EventStream,
    limit?: number,
  ): Promise<RuntimeEventEnvelope[]>;
}

export type IdempotencyResolution =
  | { readonly kind: "created"; readonly record: IdempotencyRecordRow }
  | { readonly kind: "duplicate"; readonly record: IdempotencyRecordRow }
  | { readonly kind: "conflict"; readonly record: IdempotencyRecordRow };

export interface IdempotencyRecordInput {
  readonly idempotencyKey: IdempotencyKey | string;
  readonly fingerprint: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly sequence?: number | null;
  readonly eventId?: string | null;
}

export interface IdempotencyRepository {
  find(
    scope: CompanyScope,
    idempotencyKey: IdempotencyKey | string,
  ): Promise<IdempotencyRecordRow | null>;
  record(
    scope: CompanyScope,
    input: IdempotencyRecordInput,
  ): Promise<IdempotencyResolution>;
}

export interface DurableRepositories {
  readonly events: RuntimeEventRepository;
  readonly outbox: OutboxRepository;
  readonly consumers: ConsumerRepository;
  readonly idempotency: IdempotencyRepository;
}

const DEFAULT_REPLAY_LIMIT = 100;
const MAXIMUM_REPLAY_LIMIT = 1000;
const DEFAULT_CLAIM_LIMIT = 50;
const MAXIMUM_CLAIM_LIMIT = 100;

function requirePositiveInteger(value: number, name: string): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`${name} must be a positive safe integer`);
  }
}

function boundedLimit(
  value: number | undefined,
  defaultValue: number,
  maximum: number,
  name: string,
): number {
  const limit = value ?? defaultValue;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximum) {
    throw new Error(`${name} must be between 1 and ${maximum}`);
  }
  return limit;
}

function requireValidDate(value: Date, name: string): void {
  if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
    throw new Error(`${name} must be a valid Date`);
  }
}

function requireNonEmpty(value: string, name: string): void {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new Error(`${name} must not be empty`);
  }
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stableValue);
  }
  if (typeof value !== "object" || value === null) {
    return value;
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    sorted[key] = stableValue((value as Record<string, unknown>)[key]);
  }
  return sorted;
}

function stableJson(value: unknown): string {
  return JSON.stringify(stableValue(value));
}

function validateEvent(
  input: RuntimeEventDraft,
  sequence: number,
): RuntimeEventEnvelope {
  const decoded = decodeRuntimeEvent({ ...input, sequence });
  if (decoded.kind === "event" || decoded.kind === "unknown_event_type") {
    return decoded.kind === "event" ? decoded.event : decoded.envelope;
  }
  throw new Error(
    "Runtime event does not satisfy the versioned event contract",
  );
}

function validateStoredEvent(row: RuntimeEventRow): RuntimeEventEnvelope {
  const value = {
    schemaVersion: row.schemaVersion,
    eventId: row.eventId,
    eventType: row.eventType,
    aggregateType: row.aggregateType,
    aggregateId: row.aggregateId,
    sequence: row.sequence,
    occurredAt: row.occurredAt.toISOString(),
    recordedAt: row.recordedAt.toISOString(),
    correlationId: row.correlationId,
    causationId: row.causationId,
    traceId: row.traceId,
    source: row.source,
    ...(row.employmentId === null ? {} : { employmentId: row.employmentId }),
    visibility: row.visibility,
    payload: row.payload,
  };
  const decoded = decodeRuntimeEvent(value);
  if (decoded.kind === "event" || decoded.kind === "unknown_event_type") {
    return decoded.kind === "event" ? decoded.event : decoded.envelope;
  }
  throw new Error("Stored runtime event failed versioned contract validation");
}

function eventRow(event: RuntimeEventEnvelope) {
  return {
    eventId: event.eventId,
    schemaVersion: event.schemaVersion,
    eventType: event.eventType,
    aggregateType: event.aggregateType,
    aggregateId: event.aggregateId,
    sequence: event.sequence,
    occurredAt: new Date(event.occurredAt),
    recordedAt: new Date(event.recordedAt),
    correlationId: event.correlationId,
    causationId: event.causationId,
    traceId: event.traceId,
    source: event.source,
    employmentId: event.employmentId ?? null,
    visibility: event.visibility,
    payload: event.payload,
  };
}

function matchesEvent(
  existing: RuntimeEventEnvelope,
  input: RuntimeEventDraft,
): boolean {
  return (
    stableJson(existing) ===
    stableJson({ ...input, sequence: existing.sequence })
  );
}

async function inTransaction<T>(
  storage: DatabaseExecutor,
  callback: (transaction: DatabaseExecutor) => Promise<T>,
): Promise<T> {
  return storage.transaction((transaction) => callback(transaction));
}

async function findEvent(
  storage: DatabaseExecutor,
  eventId: string,
): Promise<RuntimeEventEnvelope | null> {
  const [row] = await storage
    .select()
    .from(runtimeEvents)
    .where(eq(runtimeEvents.eventId, eventId))
    .limit(1);
  return row === undefined ? null : validateStoredEvent(row);
}

async function appendEvent(
  storage: DatabaseExecutor,
  input: RuntimeEventDraft,
): Promise<RuntimeEventEnvelope> {
  // Validate all producer-controlled fields before opening a transaction. The
  // sequence is storage-owned, so 1 is only a placeholder for envelope checks.
  validateEvent(input, 1);

  return inTransaction(storage, async (outerTransaction) => {
    const existing = await findEvent(outerTransaction, input.eventId);
    if (existing !== null) {
      if (!matchesEvent(existing, input)) {
        throw new Error("Runtime event ID was reused for a different event");
      }
      return existing;
    }

    try {
      // A nested transaction is a savepoint. If a concurrent retry races on
      // event_id, the aggregate counter update is rolled back before the
      // already-committed event is read below, so it cannot create a gap.
      return await inTransaction(outerTransaction, async (transaction) => {
        await transaction
          .insert(aggregateStreams)
          .values({
            aggregateType: input.aggregateType,
            aggregateId: input.aggregateId,
          })
          .onConflictDoNothing();
        const streamRows = await transaction
          .select()
          .from(aggregateStreams)
          .where(
            and(
              eq(aggregateStreams.aggregateType, input.aggregateType),
              eq(aggregateStreams.aggregateId, input.aggregateId),
            ),
          )
          .for("update");
        const stream = streamRows[0];
        if (stream === undefined) {
          throw new Error("Aggregate stream counter was not created");
        }
        const sequence = stream.lastSequence + 1;
        requirePositiveInteger(sequence, "aggregate sequence");
        const event = validateEvent(input, sequence);

        await transaction.insert(runtimeEvents).values(eventRow(event));
        await transaction.insert(outboxMessages).values({
          eventId: event.eventId,
        });
        await transaction
          .update(aggregateStreams)
          .set({ lastSequence: sequence, updatedAt: new Date() })
          .where(
            and(
              eq(aggregateStreams.aggregateType, input.aggregateType),
              eq(aggregateStreams.aggregateId, input.aggregateId),
            ),
          );
        return event;
      });
    } catch (error) {
      // A unique event-id conflict is the one append race that is safe to
      // resolve as a duplicate. Other database failures remain failures.
      const concurrent = await findEvent(outerTransaction, input.eventId);
      if (concurrent !== null) {
        if (!matchesEvent(concurrent, input)) {
          throw new Error("Runtime event ID was reused for a different event", {
            cause: error,
          });
        }
        return concurrent;
      }
      throw error;
    }
  });
}

function createEventRepository(
  storage: DatabaseExecutor,
): RuntimeEventRepository {
  return {
    append: (input) => appendEvent(storage, input),
    find: (eventId) => findEvent(storage, eventId),
    replay: async (stream, afterSequence = 0, limit = DEFAULT_REPLAY_LIMIT) => {
      requireNonEmpty(stream.aggregateType, "aggregateType");
      requireNonEmpty(stream.aggregateId, "aggregateId");
      if (!Number.isSafeInteger(afterSequence) || afterSequence < 0) {
        throw new Error("afterSequence must be a non-negative safe integer");
      }
      const bounded = boundedLimit(
        limit,
        DEFAULT_REPLAY_LIMIT,
        MAXIMUM_REPLAY_LIMIT,
        "replay limit",
      );
      const rows = await storage
        .select()
        .from(runtimeEvents)
        .where(
          and(
            eq(runtimeEvents.aggregateType, stream.aggregateType),
            eq(runtimeEvents.aggregateId, stream.aggregateId),
            gt(runtimeEvents.sequence, afterSequence),
          ),
        )
        .orderBy(asc(runtimeEvents.sequence))
        .limit(bounded);
      return rows.map(validateStoredEvent);
    },
  };
}

function createOutboxRepository(storage: DatabaseExecutor): OutboxRepository {
  return {
    pendingCount: async () => {
      const [row] = await storage
        .select({ count: sql<number>`count(*)` })
        .from(outboxMessages)
        .where(isNull(outboxMessages.publishedAt));
      return Number(row?.count ?? 0);
    },
    claimBatch: async (input) => {
      requireNonEmpty(input.claimToken, "claimToken");
      requireValidDate(input.now, "now");
      requireValidDate(input.leaseUntil, "leaseUntil");
      if (input.leaseUntil.getTime() <= input.now.getTime()) {
        throw new Error("leaseUntil must be later than now");
      }
      const limit = boundedLimit(
        input.limit,
        DEFAULT_CLAIM_LIMIT,
        MAXIMUM_CLAIM_LIMIT,
        "claim limit",
      );

      return inTransaction(storage, async (transaction) => {
        const rows = await transaction
          .select({ outbox: outboxMessages, event: runtimeEvents })
          .from(outboxMessages)
          .innerJoin(
            runtimeEvents,
            eq(outboxMessages.eventId, runtimeEvents.eventId),
          )
          .where(
            and(
              isNull(outboxMessages.publishedAt),
              lte(outboxMessages.availableAt, input.now),
              or(
                isNull(outboxMessages.claimExpiresAt),
                lte(outboxMessages.claimExpiresAt, input.now),
              ),
            ),
          )
          .orderBy(asc(outboxMessages.availableAt), asc(outboxMessages.eventId))
          .limit(limit)
          .for("update", { skipLocked: true });

        if (rows.length === 0) {
          return [];
        }
        const eventIds = rows.map(({ outbox }) => outbox.eventId);
        await transaction
          .update(outboxMessages)
          .set({
            claimToken: input.claimToken,
            claimExpiresAt: input.leaseUntil,
            attemptCount: sql`${outboxMessages.attemptCount} + 1`,
          })
          .where(inArray(outboxMessages.eventId, eventIds));

        return rows.map(({ outbox, event }) => ({
          event: validateStoredEvent(event),
          eventId: outbox.eventId,
          attemptCount: outbox.attemptCount + 1,
          claimToken: input.claimToken,
          claimExpiresAt: input.leaseUntil,
        }));
      });
    },
    markPublished: async (eventId, claimToken) => {
      requireNonEmpty(eventId, "eventId");
      requireNonEmpty(claimToken, "claimToken");
      const rows = await storage
        .update(outboxMessages)
        .set({
          publishedAt: new Date(),
          claimToken: null,
          claimExpiresAt: null,
        })
        .where(
          and(
            eq(outboxMessages.eventId, eventId),
            eq(outboxMessages.claimToken, claimToken),
            isNull(outboxMessages.publishedAt),
          ),
        )
        .returning({ eventId: outboxMessages.eventId });
      return rows.length === 1;
    },
    retry: async (eventId, claimToken, input) => {
      requireNonEmpty(eventId, "eventId");
      requireNonEmpty(claimToken, "claimToken");
      requireValidDate(input.availableAt, "availableAt");
      if (
        input.errorCode !== null &&
        !/^[A-Z][A-Z0-9_]{0,127}$/.test(input.errorCode)
      ) {
        throw new Error("Outbox retry requires a bounded stable error code");
      }
      const rows = await storage
        .update(outboxMessages)
        .set({
          availableAt: input.availableAt,
          claimToken: null,
          claimExpiresAt: null,
          lastErrorCode: input.errorCode,
        })
        .where(
          and(
            eq(outboxMessages.eventId, eventId),
            eq(outboxMessages.claimToken, claimToken),
            isNull(outboxMessages.publishedAt),
          ),
        )
        .returning({ eventId: outboxMessages.eventId });
      return rows.length === 1;
    },
  };
}

async function cursorRow(
  storage: DatabaseExecutor,
  consumerId: string,
  stream: EventStream,
  lock: boolean,
): Promise<ConsumerCursorRow | null> {
  const query = storage
    .select()
    .from(consumerCursors)
    .where(
      and(
        eq(consumerCursors.consumerId, consumerId),
        eq(consumerCursors.aggregateType, stream.aggregateType),
        eq(consumerCursors.aggregateId, stream.aggregateId),
      ),
    )
    .limit(1);
  const rows = lock ? await query.for("update") : await query;
  return rows[0] ?? null;
}

function createConsumerRepository(
  storage: DatabaseExecutor,
  events: RuntimeEventRepository,
): ConsumerRepository {
  return {
    getCursor: async (consumerId, stream) => {
      requireNonEmpty(consumerId, "consumerId");
      requireNonEmpty(stream.aggregateType, "aggregateType");
      requireNonEmpty(stream.aggregateId, "aggregateId");
      const row = await cursorRow(storage, consumerId, stream, false);
      return row?.sequence ?? 0;
    },
    deliver: async (consumerId, event) => {
      requireNonEmpty(consumerId, "consumerId");
      const { sequence, ...eventDraft } = event;
      const validated = validateEvent(eventDraft, sequence);
      const stream = {
        aggregateType: validated.aggregateType,
        aggregateId: validated.aggregateId,
      };

      return inTransaction(storage, async (transaction) => {
        await transaction
          .insert(consumerCursors)
          .values({
            consumerId,
            aggregateType: stream.aggregateType,
            aggregateId: stream.aggregateId,
          })
          .onConflictDoNothing();
        const row = await cursorRow(transaction, consumerId, stream, true);
        if (row === null) {
          throw new Error("Consumer cursor was not created");
        }

        const receipt = await transaction
          .select({ eventId: consumerEventReceipts.eventId })
          .from(consumerEventReceipts)
          .where(
            and(
              eq(consumerEventReceipts.consumerId, consumerId),
              eq(consumerEventReceipts.eventId, validated.eventId),
            ),
          )
          .limit(1);
        if (receipt.length > 0 || validated.sequence <= row.sequence) {
          return { kind: "duplicate" as const, cursor: row.sequence };
        }
        if (validated.sequence > row.sequence + 1) {
          return {
            kind: "gap" as const,
            cursor: row.sequence,
            expectedSequence: row.sequence + 1,
          };
        }

        const inserted = await transaction
          .insert(consumerEventReceipts)
          .values({
            consumerId,
            eventId: validated.eventId,
            aggregateType: validated.aggregateType,
            aggregateId: validated.aggregateId,
            sequence: validated.sequence,
          })
          .onConflictDoNothing()
          .returning({ eventId: consumerEventReceipts.eventId });
        if (inserted.length === 0) {
          return { kind: "duplicate" as const, cursor: row.sequence };
        }

        const nextCursor = validated.sequence;
        await transaction
          .update(consumerCursors)
          .set({ sequence: nextCursor, updatedAt: new Date() })
          .where(
            and(
              eq(consumerCursors.consumerId, consumerId),
              eq(consumerCursors.aggregateType, stream.aggregateType),
              eq(consumerCursors.aggregateId, stream.aggregateId),
            ),
          );
        // Once the contiguous cursor has moved, older event IDs are redundant:
        // their sequence alone proves they are duplicates. This keeps the
        // receipt set bounded without weakening gap detection.
        await transaction
          .delete(consumerEventReceipts)
          .where(
            and(
              eq(consumerEventReceipts.consumerId, consumerId),
              eq(consumerEventReceipts.aggregateType, stream.aggregateType),
              eq(consumerEventReceipts.aggregateId, stream.aggregateId),
              lt(consumerEventReceipts.sequence, nextCursor),
            ),
          );
        return { kind: "accepted" as const, cursor: nextCursor };
      });
    },
    replay: async (consumerId, stream, limit = DEFAULT_REPLAY_LIMIT) => {
      const cursor = await thisCursor(storage, consumerId, stream);
      return events.replay(stream, cursor, limit);
    },
  };
}

async function thisCursor(
  storage: DatabaseExecutor,
  consumerId: string,
  stream: EventStream,
): Promise<number> {
  requireNonEmpty(consumerId, "consumerId");
  requireNonEmpty(stream.aggregateType, "aggregateType");
  requireNonEmpty(stream.aggregateId, "aggregateId");
  const row = await cursorRow(storage, consumerId, stream, false);
  return row?.sequence ?? 0;
}

function createIdempotencyRepository(
  storage: DatabaseExecutor,
): IdempotencyRepository {
  return {
    find: async (scope, idempotencyKey) => {
      const [row] = await storage
        .select()
        .from(idempotencyRecords)
        .where(
          and(
            eq(idempotencyRecords.companyId, scope.companyId),
            eq(idempotencyRecords.idempotencyKey, idempotencyKey),
          ),
        )
        .limit(1);
      return row ?? null;
    },
    record: async (scope, input) => {
      requireNonEmpty(input.idempotencyKey, "idempotencyKey");
      if (!isIdempotencyKey(input.idempotencyKey)) {
        throw new Error("idempotencyKey does not satisfy its contract");
      }
      requireNonEmpty(input.fingerprint, "fingerprint");
      requireNonEmpty(input.aggregateType, "aggregateType");
      requireNonEmpty(input.aggregateId, "aggregateId");
      if (
        input.sequence !== null &&
        input.sequence !== undefined &&
        (!Number.isSafeInteger(input.sequence) || input.sequence < 1)
      ) {
        throw new Error("idempotency sequence must be positive or null");
      }

      const inserted = await storage
        .insert(idempotencyRecords)
        .values({
          companyId: scope.companyId,
          idempotencyKey: input.idempotencyKey,
          fingerprint: input.fingerprint,
          aggregateType: input.aggregateType,
          aggregateId: input.aggregateId,
          sequence: input.sequence ?? null,
          eventId: input.eventId ?? null,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted.length > 0) {
        const [record] = inserted;
        if (record === undefined) {
          throw new Error("Idempotency insert returned no row");
        }
        return { kind: "created", record };
      }

      const existing = await thisIdempotency(
        storage,
        scope.companyId,
        input.idempotencyKey,
      );
      if (existing === null) {
        throw new Error("Idempotency record disappeared after a conflict");
      }
      return {
        kind:
          existing.fingerprint === input.fingerprint ? "duplicate" : "conflict",
        record: existing,
      };
    },
  };
}

async function thisIdempotency(
  storage: DatabaseExecutor,
  companyId: CompanyId,
  idempotencyKey: IdempotencyKey | string,
): Promise<IdempotencyRecordRow | null> {
  const [row] = await storage
    .select()
    .from(idempotencyRecords)
    .where(
      and(
        eq(idempotencyRecords.companyId, companyId),
        eq(idempotencyRecords.idempotencyKey, idempotencyKey),
      ),
    )
    .limit(1);
  return row ?? null;
}

export function createDurableRepositories(
  storage: DatabaseExecutor,
): DurableRepositories {
  const events = createEventRepository(storage);
  return {
    events,
    outbox: createOutboxRepository(storage),
    consumers: createConsumerRepository(storage, events),
    idempotency: createIdempotencyRepository(storage),
  };
}
