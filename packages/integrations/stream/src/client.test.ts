import assert from "node:assert/strict";
import { test } from "node:test";

import { NdjsonEventStreamClient } from "./client.ts";
import type { EventDelivery, StreamStatus } from "./port.ts";
import { RecordingStreamTransport, frameLine } from "./recording.ts";
import type { RecordedConnection } from "./recording.ts";
import type { StreamTarget } from "./transport.ts";

/**
 * The subscription, driven the way a bad network drives it.
 *
 * Every one of these replays a script through the real client. What they fix
 * is the client's decisions — resume, deduplicate, report, give up — not the
 * socket, which the recording transport stands in for (INV-018).
 */

const TARGET: StreamTarget = {
  companyId: "company-demo-0001",
  projectId: "project-demo-0001",
  aggregateType: "run",
  aggregateId: "run_demo_0001",
  consumerId: "office-demo-0001",
};

const DIGEST =
  "sha256:0000000300000003000000030000000300000003000000030000000300000003";

function eventLine(
  sequence: number,
  eventId = `evt_demo_${String(sequence).padStart(4, "0")}`,
  eventType = "file.written",
): string {
  return frameLine({
    kind: "event",
    event: {
      schemaVersion: 1,
      eventId,
      eventType,
      aggregateType: "run",
      aggregateId: TARGET.aggregateId,
      sequence,
      occurredAt: "2026-08-24T00:00:00.000Z",
      recordedAt: "2026-08-24T00:00:00.100Z",
      correlationId: "corr_demo_0001",
      causationId: "activity_demo_0001",
      traceId: "00000000000000000000000000000001",
      source: "sandbox",
      visibility: "user",
      payload: {
        projectRelativePath: "src/a.ts",
        operation: "created",
        contentIncluded: false,
        contentDigest: DIGEST,
      },
    },
  });
}

interface Ran {
  readonly client: NdjsonEventStreamClient;
  readonly transport: RecordingStreamTransport;
  readonly delivered: EventDelivery[];
  readonly statuses: StreamStatus[];
}

/** Starts a client on a script and lets it run to a standstill. */
async function run(connections: readonly RecordedConnection[]): Promise<Ran> {
  const transport = new RecordingStreamTransport({ connections });
  const delivered: EventDelivery[] = [];
  const statuses: StreamStatus[] = [];
  const client = new NdjsonEventStreamClient({
    transport,
    target: TARGET,
    // Retries happen at once; waiting for real milliseconds would only make
    // the test slower, not more truthful.
    backoffMilliseconds: [0, 0, 0],
    setTimeout: (fire) => {
      queueMicrotask(fire);
      return 0;
    },
    clearTimeout: () => {},
  });
  client.subscribe((delivery) => delivered.push(delivery));
  client.watch((status) => statuses.push(status));
  client.start();
  // Let every queued continuation drain; nothing here schedules real time.
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
  client.stop();
  return { client, transport, delivered, statuses };
}

test("events on the wire arrive as events, in order", async () => {
  const ran = await run([{ lines: [eventLine(1), eventLine(2)] }]);
  assert.deepEqual(
    ran.delivered.map((one) => one.kind),
    ["event", "event"],
  );
  assert.equal(ran.client.cursor(TARGET.aggregateId), 2);
});

test("a heartbeat is not something the office is told about", async () => {
  // It proves the connection is alive. An office that drew it would be
  // showing activity nobody performed (INV-002).
  const ran = await run([
    { lines: [frameLine({ kind: "heartbeat", cursor: 0 }), eventLine(1)] },
  ]);
  assert.deepEqual(
    ran.delivered.map((one) => one.kind),
    ["event"],
  );
});

test("a redelivered event is dropped before any listener sees it", async () => {
  const ran = await run([
    { lines: [eventLine(1), eventLine(1), eventLine(2)] },
  ]);
  assert.equal(ran.delivered.length, 2);
  assert.equal(ran.client.cursor(TARGET.aggregateId), 2);
});

test("a gap is reported, and does not advance the cursor past it", async () => {
  const ran = await run([
    {
      lines: [
        eventLine(1),
        frameLine({ kind: "gap", cursor: 1, expectedSequence: 2 }),
        eventLine(3),
      ],
    },
  ]);
  const kinds = ran.delivered.map((one) => one.kind);
  assert.deepEqual(kinds, ["event", "gap", "event"]);
  assert.equal(
    ran.client.cursor(TARGET.aggregateId),
    1,
    "resuming from 3 would skip 2 in silence",
  );
});

test("a line this build cannot read is delivered rather than discarded", async () => {
  const ran = await run([
    {
      lines: [
        frameLine({
          kind: "event",
          event: { schemaVersion: 1, eventId: "evt_broken_0001" },
        }),
        eventLine(1),
      ],
    },
  ]);
  assert.deepEqual(
    ran.delivered.map((one) => one.kind),
    ["undecodable", "event"],
  );
});

test("an event type this build has no schema for keeps its envelope", async () => {
  // The office can show that a run is doing something it does not recognise,
  // which is not the same as showing nothing (INV-013).
  const ran = await run([
    { lines: [eventLine(1, "evt_future_0001", "quantum.entangled")] },
  ]);
  const first = ran.delivered[0];
  assert.equal(first?.kind, "unknown_type");
  if (first?.kind !== "unknown_type") return;
  assert.equal(first.envelope.eventType, "quantum.entangled");
});

test("garbage on the wire is skipped without ending the stream", async () => {
  const ran = await run([{ lines: ["{not json", eventLine(1)] }]);
  assert.deepEqual(
    ran.delivered.map((one) => one.kind),
    ["event"],
  );
});

test("a dropped connection reconnects with the same consumer", async () => {
  // Resumption is the server's, held against consumerId. The client's part is
  // to come back asking as the same consumer rather than as a new one.
  const ran = await run([
    { lines: [eventLine(1)], failAfter: 1 },
    { lines: [eventLine(2)] },
  ]);

  assert.ok(ran.transport.attempts >= 2, "it came back");
  assert.deepEqual(
    ran.transport.opened.slice(0, 2).map((one) => one.consumerId),
    [TARGET.consumerId, TARGET.consumerId],
    "a reconnection is the same consumer, so the server can resume it",
  );
  assert.equal(ran.client.cursor(TARGET.aggregateId), 2);
  assert.deepEqual(
    ran.delivered.map((one) => one.kind),
    ["event", "event"],
  );
});

test("an event repeated across a reconnection is not a second fact", async () => {
  const ran = await run([
    { lines: [eventLine(1), eventLine(2)], failAfter: 2 },
    { lines: [eventLine(2), eventLine(3)] },
  ]);
  assert.equal(ran.delivered.length, 3, "1, 2, 3 — not 2 twice");
  assert.equal(ran.client.cursor(TARGET.aggregateId), 3);
});

test("a refused stream is not retried forever", async () => {
  const ran = await run([{ lines: [], ending: "refuse" }]);
  const last = ran.statuses.at(-1);
  assert.equal(last?.kind, "offline");
  assert.ok(ran.transport.attempts <= 3, "it stopped asking");
});

test("a refusal to authorize is final, not a network hiccup", async () => {
  // Retrying an unauthorized subscription is how a client locks an account
  // out. The code is stable and carries no provider text (INV-008).
  const ran = await run([
    { lines: [], ending: "refuse", refusal: "NOT_AUTHORIZED" },
  ]);
  assert.equal(ran.transport.attempts, 1);
  assert.deepEqual(ran.statuses.at(-1), {
    kind: "offline",
    reason: "NOT_AUTHORIZED",
  });
});

test("the office is told the connection is up before anything arrives", async () => {
  const ran = await run([{ lines: [eventLine(1)] }]);
  assert.deepEqual(
    ran.statuses.slice(0, 3).map((one) => one.kind),
    ["connecting", "connecting", "connected"],
    "watch reports where it stands, then it connects",
  );
  assert.equal(
    ran.statuses.at(-1)?.kind,
    "offline",
    "the script runs out and it stops asking",
  );
});

test("stopping closes the connection and schedules nothing", async () => {
  const transport = new RecordingStreamTransport({
    connections: [{ lines: [eventLine(1)], ending: "refuse" }],
  });
  const client = new NdjsonEventStreamClient({
    transport,
    target: TARGET,
    backoffMilliseconds: [0, 0],
    setTimeout: () => {
      throw new Error("a stopped client must not schedule a retry");
    },
    clearTimeout: () => {},
  });
  client.stop();
  client.start();
  await Promise.resolve();
  assert.equal(transport.attempts, 0);
});
