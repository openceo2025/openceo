import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { RUNTIME_EVENT_EXAMPLES, parseRuntimeEvent } from "@openceo/contracts";
import type { RuntimeEventEnvelope } from "@openceo/contracts";
import { companyId } from "@openceo/domain";
import { eq, inArray } from "drizzle-orm";
import {
  LOCAL_DATABASE_OPTIONS,
  aggregateStreams,
  companies,
  consumerCursors,
  consumerEventReceipts,
  createRepositories,
  idempotencyRecords,
  openDatabase,
  outboxMessages,
  runtimeEvents,
  withDatabaseTransaction,
} from "./index.ts";
import type { RuntimeEventDraft } from "./event-repositories.ts";

const enabled = process.env["OPENCEO_DATABASE_INTEGRATION"] === "1";

function draft(
  eventId: string,
  aggregateId: string,
  causationId: string,
  recordedAt: string,
): RuntimeEventDraft {
  const example = RUNTIME_EVENT_EXAMPLES[0];
  if (example === undefined) {
    throw new Error("The runtime event examples are empty");
  }
  const parsed = parseRuntimeEvent(example.event);
  const withoutSequence: RuntimeEventDraft = {
    schemaVersion: parsed.schemaVersion,
    eventId: parsed.eventId,
    eventType: parsed.eventType,
    aggregateType: parsed.aggregateType,
    aggregateId: parsed.aggregateId,
    occurredAt: parsed.occurredAt,
    recordedAt: parsed.recordedAt,
    correlationId: parsed.correlationId,
    causationId: parsed.causationId,
    traceId: parsed.traceId,
    source: parsed.source,
    visibility: parsed.visibility,
    payload: parsed.payload,
  };
  return {
    ...withoutSequence,
    eventId,
    aggregateId,
    causationId,
    recordedAt,
  };
}

async function clean(
  db: ReturnType<typeof openDatabase>["db"],
  eventIds: readonly string[],
  aggregateId: string,
  company: string | null,
): Promise<void> {
  if (eventIds.length > 0) {
    await db
      .delete(consumerEventReceipts)
      .where(inArray(consumerEventReceipts.eventId, eventIds));
    await db
      .delete(outboxMessages)
      .where(inArray(outboxMessages.eventId, eventIds));
    await db
      .delete(idempotencyRecords)
      .where(inArray(idempotencyRecords.eventId, eventIds));
    await db
      .delete(runtimeEvents)
      .where(inArray(runtimeEvents.eventId, eventIds));
  }
  await db
    .delete(consumerCursors)
    .where(eq(consumerCursors.aggregateId, aggregateId));
  await db
    .delete(aggregateStreams)
    .where(eq(aggregateStreams.aggregateId, aggregateId));
  if (company !== null) {
    await db
      .delete(idempotencyRecords)
      .where(eq(idempotencyRecords.companyId, company));
    await db.delete(companies).where(eq(companies.id, company));
  }
}

test(
  "DB-002 transactional outbox, concurrency, retry, dedupe, and replay",
  {
    skip: enabled
      ? false
      : "set OPENCEO_DATABASE_INTEGRATION=1 to run PostgreSQL tests",
    concurrency: false,
  },
  async () => {
    const handle = openDatabase(
      process.env["DATABASE_URL"] ?? LOCAL_DATABASE_OPTIONS,
    );
    const migrationsFolder = fileURLToPath(
      new URL("../migrations", import.meta.url),
    );
    const eventIds: string[] = [];
    const rollbackCompany = companyId("db002-company-rollback");
    const idempotencyCompany = companyId("db002-company-idempotency");
    const sequenceAggregate = "run-db002-sequence";
    const deliveryAggregate = "run-db002-delivery";

    try {
      await migrate(handle.db, { migrationsFolder });
      const repositories = createRepositories(handle.db);

      const rollbackEvent = draft(
        "evt_db002_rollback_0001",
        "run-db002-rollback",
        "activity_db002_rollback",
        "2026-08-14T00:00:01.100Z",
      );
      eventIds.push(rollbackEvent.eventId);
      await assert.rejects(
        withDatabaseTransaction(handle.db, async (transaction) => {
          await transaction.companies.insert({ companyId: rollbackCompany });
          await transaction.events.append(rollbackEvent);
          throw new Error("test rollback");
        }),
        /test rollback/,
      );
      assert.equal(await repositories.events.find(rollbackEvent.eventId), null);
      const rollbackOutbox = await handle.db
        .select()
        .from(outboxMessages)
        .where(eq(outboxMessages.eventId, rollbackEvent.eventId));
      assert.equal(rollbackOutbox.length, 0);

      const concurrentDrafts = Array.from({ length: 12 }, (_, index) =>
        draft(
          "evt_db002_sequence_" + String(index + 1).padStart(4, "0"),
          sequenceAggregate,
          "activity_db002_sequence_" + String(index + 1).padStart(4, "0"),
          "2026-08-14T00:01:" + String(index + 1).padStart(2, "0") + ".100Z",
        ),
      );
      eventIds.push(...concurrentDrafts.map((event) => event.eventId));
      const concurrentResults = await Promise.all(
        concurrentDrafts.map((event) => repositories.events.append(event)),
      );
      assert.deepEqual(
        concurrentResults.map((event) => event.sequence).sort((a, b) => a - b),
        Array.from(
          { length: concurrentDrafts.length },
          (_, index) => index + 1,
        ),
      );
      const replayedConcurrent = await repositories.events.replay({
        aggregateType: "run",
        aggregateId: sequenceAggregate,
      });
      assert.deepEqual(
        replayedConcurrent.map((event) => event.sequence),
        Array.from(
          { length: concurrentDrafts.length },
          (_, index) => index + 1,
        ),
      );

      const deliveryDrafts = Array.from({ length: 3 }, (_, index) =>
        draft(
          "evt_db002_delivery_" + String(index + 1).padStart(4, "0"),
          deliveryAggregate,
          "activity_db002_delivery_" + String(index + 1).padStart(4, "0"),
          "2026-08-14T00:02:" + String(index + 1).padStart(2, "0") + ".100Z",
        ),
      );
      eventIds.push(...deliveryDrafts.map((event) => event.eventId));
      const deliveryEvents: RuntimeEventEnvelope[] = [];
      for (const event of deliveryDrafts) {
        deliveryEvents.push(await repositories.events.append(event));
      }
      const [deliveryOne, deliveryTwo, deliveryThree] = deliveryEvents;
      if (
        deliveryOne === undefined ||
        deliveryTwo === undefined ||
        deliveryThree === undefined
      ) {
        throw new Error("Expected three delivery events");
      }

      const now = new Date();
      const leaseUntil = new Date(now.getTime() + 60_000);
      const firstClaim = await repositories.outbox.claimBatch({
        claimToken: "claim_db002_first",
        now,
        leaseUntil,
        limit: 1,
      });
      assert.equal(firstClaim.length, 1);
      const first = firstClaim[0];
      if (first === undefined) {
        throw new Error("Expected one outbox claim");
      }
      assert.equal(first.attemptCount, 1);
      assert.equal(
        await repositories.outbox.markPublished(first.eventId, "wrong_claim"),
        false,
      );
      assert.equal(
        await repositories.outbox.retry(first.eventId, first.claimToken, {
          availableAt: new Date(now.getTime() - 1_000),
          errorCode: "PUBLISH_TEMPORARY_FAILURE",
        }),
        true,
      );
      const retryClaim = await repositories.outbox.claimBatch({
        claimToken: "claim_db002_retry",
        now,
        leaseUntil,
        limit: 1,
      });
      assert.equal(retryClaim.length, 1);
      assert.equal(retryClaim[0]?.eventId, first.eventId);
      assert.equal(retryClaim[0]?.attemptCount, 2);
      assert.equal(
        await repositories.outbox.markPublished(
          first.eventId,
          "claim_db002_retry",
        ),
        true,
      );

      const consumer = "office-db002";
      assert.deepEqual(
        await repositories.consumers.deliver(consumer, deliveryTwo),
        { kind: "gap", cursor: 0, expectedSequence: 1 },
      );
      assert.deepEqual(
        await repositories.consumers
          .replay(
            consumer,
            { aggregateType: "run", aggregateId: deliveryAggregate },
            10,
          )
          .then((events) => events.map((event) => event.sequence)),
        [1, 2, 3],
      );
      assert.deepEqual(
        await repositories.consumers.deliver(consumer, deliveryOne),
        { kind: "accepted", cursor: 1 },
      );
      assert.deepEqual(
        await repositories.consumers.deliver(consumer, deliveryOne),
        { kind: "duplicate", cursor: 1 },
      );
      assert.deepEqual(
        await repositories.consumers.deliver(consumer, deliveryTwo),
        { kind: "accepted", cursor: 2 },
      );
      assert.deepEqual(
        await repositories.consumers.deliver(consumer, deliveryThree),
        { kind: "accepted", cursor: 3 },
      );
      assert.deepEqual(
        await repositories.events
          .replay(
            { aggregateType: "run", aggregateId: deliveryAggregate },
            1,
            10,
          )
          .then((events) => events.map((event) => event.sequence)),
        [2, 3],
      );
      assert.deepEqual(
        await repositories.consumers.replay(consumer, {
          aggregateType: "run",
          aggregateId: deliveryAggregate,
        }),
        [],
      );

      await repositories.companies.insert({ companyId: idempotencyCompany });
      const idempotencyScope = { companyId: idempotencyCompany };
      const created = await repositories.idempotency.record(idempotencyScope, {
        idempotencyKey: "db002-idempotency-key-0001",
        fingerprint: "fingerprint-a",
        aggregateType: "run",
        aggregateId: deliveryAggregate,
        sequence: 3,
        eventId: deliveryThree.eventId,
      });
      assert.equal(created.kind, "created");
      const duplicate = await repositories.idempotency.record(
        idempotencyScope,
        {
          idempotencyKey: "db002-idempotency-key-0001",
          fingerprint: "fingerprint-a",
          aggregateType: "run",
          aggregateId: deliveryAggregate,
          sequence: 3,
          eventId: deliveryThree.eventId,
        },
      );
      assert.equal(duplicate.kind, "duplicate");
      const conflict = await repositories.idempotency.record(idempotencyScope, {
        idempotencyKey: "db002-idempotency-key-0001",
        fingerprint: "fingerprint-b",
        aggregateType: "run",
        aggregateId: deliveryAggregate,
      });
      assert.equal(conflict.kind, "conflict");
    } finally {
      await clean(handle.db, eventIds, sequenceAggregate, null);
      await clean(handle.db, [], deliveryAggregate, idempotencyCompany);
      await clean(handle.db, [], "run-db002-rollback", rollbackCompany);
      await handle.close();
    }
  },
);
