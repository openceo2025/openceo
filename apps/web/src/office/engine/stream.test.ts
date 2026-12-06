import assert from "node:assert/strict";
import { test } from "node:test";

import { decodeRuntimeEvent } from "@openceo/contracts";
import { FakeEventStreamClient } from "../../client/fakes.ts";
import type { EventDelivery } from "../../client/ports.ts";
import { OFFICE_EVENT_TYPES, createStream, opening } from "./stream.ts";

/**
 * The office's own events have to survive the wire.
 *
 * The client decodes with the same validator the Control Plane is checked by,
 * and a value it refuses is delivered as a diagnostic rather than as work. That
 * failure is silent from inside the engine — the office simply opens empty — so
 * these tests decode the fixtures instead of trusting them (INV-001).
 */

test("every event the office can write decodes as that event", () => {
  const stream = createStream();
  for (const eventType of OFFICE_EVENT_TYPES) {
    const decoded = decodeRuntimeEvent(
      stream.envelope({
        run: `run_demo_0001`,
        employment: "opus-api",
        event: eventType,
      }),
    );
    assert.equal(
      decoded.kind,
      "event",
      `${eventType} was refused: ${JSON.stringify(decoded)}`,
    );
  }
});

test("the opening arrives as work, not as diagnostics", () => {
  const client = new FakeEventStreamClient();
  const received: EventDelivery[] = [];
  client.subscribe((delivery) => received.push(delivery));

  const stream = createStream();
  for (const line of opening()) client.deliver(stream.envelope(line));

  assert.equal(received.length, opening().length, "nothing was dropped");
  const refused = received.filter((delivery) => delivery.kind !== "event");
  assert.deepEqual(refused, [], "every opening event was readable");
});

test("the opening names an employment on every event", () => {
  // A figure is drawn for an employment, so an opening event without one is an
  // opening the office cannot stand anybody up for (ADR 0038).
  const stream = createStream();
  for (const line of opening()) {
    const decoded = decodeRuntimeEvent(stream.envelope(line));
    assert.equal(decoded.kind, "event");
    if (decoded.kind !== "event") continue;
    assert.equal(decoded.event.employmentId, line.employment);
  }
});

test("a written payload completes the default rather than replacing it", () => {
  // The office names the approval it is answering and nothing else; the rest of
  // the shape the contract demands is filled in for it.
  const stream = createStream();
  const decoded = decodeRuntimeEvent(
    stream.envelope({
      run: "run_demo_0001",
      employment: "opus-api",
      event: "approval.resolved",
      payload: { approvalId: "approval-demo-0009", resolution: "rejected" },
    }),
  );
  assert.equal(decoded.kind, "event");
  if (decoded.kind !== "event") return;
  const payload = decoded.event.payload as Record<string, unknown>;
  assert.equal(payload["approvalId"], "approval-demo-0009");
  assert.equal(payload["resolution"], "rejected");
  assert.ok(payload["argumentsFingerprint"], "the rest was filled in");
});
