import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPABILITIES,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
  ProjectEventStream,
} from "./index.ts";
import type {
  EventStreamIdentity,
  EventStreamStore,
  ProjectScopedEvent,
} from "./event-stream.ts";
import { RUNTIME_EVENT_EXAMPLES, parseRuntimeEvent } from "@openceo/contracts";
import type { RuntimeEventEnvelope } from "@openceo/contracts";

const COMPANY = "company_stream_01";
const PROJECT = "project_stream_01";
const OTHER_PROJECT = "project_stream_02";
const AGGREGATE = "run_stream_01";
const ACTOR = "user_stream_01";
const TARGET = {
  companyId: COMPANY,
  projectId: PROJECT,
  aggregateType: "run",
  aggregateId: AGGREGATE,
} as const;

function event(
  sequence: number,
  visibility: "user" | "internal" = "user",
): RuntimeEventEnvelope {
  const example = RUNTIME_EVENT_EXAMPLES[0];
  if (example === undefined) {
    throw new Error("The runtime event examples are empty");
  }
  const parsed = parseRuntimeEvent(example.event);
  return Object.freeze({
    ...parsed,
    eventId: `evt_stream_${String(sequence).padStart(4, "0")}`,
    aggregateId: AGGREGATE,
    sequence,
    visibility,
  });
}

class MemoryEventStore implements EventStreamStore {
  readonly events: RuntimeEventEnvelope[] = [];
  readonly #cursors = new Map<string, number>();
  readonly #receipts = new Set<string>();

  async getCursor(consumerId: string): Promise<number> {
    return this.#cursors.get(consumerId) ?? 0;
  }

  async deliver(
    consumerId: string,
    incoming: RuntimeEventEnvelope,
  ): Promise<
    | { readonly kind: "accepted"; readonly cursor: number }
    | { readonly kind: "duplicate"; readonly cursor: number }
    | {
        readonly kind: "gap";
        readonly cursor: number;
        readonly expectedSequence: number;
      }
  > {
    const cursor = this.#cursors.get(consumerId) ?? 0;
    if (
      this.#receipts.has(`${consumerId}:${incoming.eventId}`) ||
      incoming.sequence <= cursor
    ) {
      return { kind: "duplicate", cursor };
    }
    if (incoming.sequence > cursor + 1) {
      return {
        kind: "gap",
        cursor,
        expectedSequence: cursor + 1,
      };
    }
    this.#receipts.add(`${consumerId}:${incoming.eventId}`);
    this.#cursors.set(consumerId, incoming.sequence);
    return { kind: "accepted", cursor: incoming.sequence };
  }

  async replay(
    consumerId: string,
    stream: EventStreamIdentity,
    limit = 100,
  ): Promise<RuntimeEventEnvelope[]> {
    const cursor = await this.getCursor(consumerId);
    return this.events
      .filter(
        (candidate) =>
          candidate.aggregateType === stream.aggregateType &&
          candidate.aggregateId === stream.aggregateId &&
          candidate.sequence > cursor,
      )
      .sort((left, right) => left.sequence - right.sequence)
      .slice(0, limit);
  }
}

function stream(store: EventStreamStore, maxPendingFrames?: number) {
  const input = {
    authorization: createInMemoryAuthorizationPolicy([
      createMembershipRecord({
        companyId: COMPANY,
        actorId: ACTOR,
        role: "member",
        capabilities: CAPABILITIES.filter(
          (capability) => capability === "work_item.read",
        ),
      }),
    ]),
    store,
  };
  return new ProjectEventStream(
    maxPendingFrames === undefined
      ? input
      : { ...input, options: { maxPendingFrames } },
  );
}

function openRequest(projectId = PROJECT) {
  return {
    ...TARGET,
    projectId,
    principal: { actorId: ACTOR, actorKind: "human" as const },
    consumerId: "office-browser-01",
  };
}

function scoped(
  target: ProjectScopedEvent["target"],
  value: RuntimeEventEnvelope,
): ProjectScopedEvent {
  return { target, event: value };
}

test("authorized stream replays, resumes, deduplicates, and heartbeats", async () => {
  const store = new MemoryEventStore();
  store.events.push(event(1), event(2));
  const hub = stream(store);
  const opened = await hub.open(openRequest());
  assert.equal(opened.kind, "opened");
  if (opened.kind !== "opened") {
    throw new Error("expected stream to open");
  }

  assert.equal((await opened.session.next()).kind, "event");
  assert.equal((await opened.session.next()).kind, "event");

  store.events.push(event(3));
  hub.publish(scoped(TARGET, event(3)));
  const live = await opened.session.next();
  assert.equal(live.kind, "event");
  if (live.kind === "event") {
    assert.equal(live.event.sequence, 3);
  }
  hub.publish(scoped(TARGET, event(3)));
  assert.equal((await opened.session.next(1)).kind, "heartbeat");

  opened.session.close("client");
  store.events.push(event(4));
  const resumed = await hub.open(openRequest());
  assert.equal(resumed.kind, "opened");
  if (resumed.kind !== "opened") {
    throw new Error("expected reconnect to open");
  }
  const replayed = await resumed.session.next();
  assert.equal(replayed.kind, "event");
  if (replayed.kind === "event") {
    assert.equal(replayed.event.sequence, 4);
  }
});

test("a forward gap is reported before durable replay fills the stream", async () => {
  const store = new MemoryEventStore();
  const hub = stream(store);
  const opened = await hub.open(openRequest());
  assert.equal(opened.kind, "opened");
  if (opened.kind !== "opened") {
    throw new Error("expected stream to open");
  }

  store.events.push(event(1), event(2));
  hub.publish(scoped(TARGET, event(2)));

  const gap = await opened.session.next();
  assert.deepEqual(gap, { kind: "gap", cursor: 0, expectedSequence: 1 });
  const first = await opened.session.next();
  const second = await opened.session.next();
  assert.equal(first.kind, "event");
  assert.equal(second.kind, "event");
  if (first.kind === "event" && second.kind === "event") {
    assert.deepEqual([first.event.sequence, second.event.sequence], [1, 2]);
  }
});

test("authorization and visibility are checked before broadcast", async () => {
  const store = new MemoryEventStore();
  const hub = stream(store);
  const denied = await hub.open({
    ...openRequest(),
    principal: { actorId: "other-user", actorKind: "human" },
  });
  assert.deepEqual(denied, { kind: "rejected", code: "NOT_AUTHORIZED" });

  const opened = await hub.open(openRequest());
  assert.equal(opened.kind, "opened");
  if (opened.kind !== "opened") {
    throw new Error("expected stream to open");
  }
  hub.publish(scoped(TARGET, event(1)));
  assert.equal((await opened.session.next()).kind, "event");
  hub.publish(scoped({ ...TARGET, projectId: OTHER_PROJECT }, event(1)));
  hub.publish(scoped(TARGET, event(2, "internal")));
  assert.equal((await opened.session.next(1)).kind, "heartbeat");
});

test("a slow session is closed at its bounded queue instead of blocking publish", async () => {
  const store = new MemoryEventStore();
  const hub = stream(store, 1);
  const opened = await hub.open(openRequest());
  assert.equal(opened.kind, "opened");
  if (opened.kind !== "opened") {
    throw new Error("expected stream to open");
  }
  store.events.push(event(1), event(2));
  hub.publish(scoped(TARGET, event(1)));
  hub.publish(scoped(TARGET, event(2)));

  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(await opened.session.next(), {
    kind: "closed",
    reason: "backpressure",
  });
});
