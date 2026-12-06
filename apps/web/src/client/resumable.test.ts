import assert from "node:assert/strict";
import test from "node:test";
import { RUNTIME_EVENT_EXAMPLES } from "@openceo/contracts";
import {
  ResumableEventStreamClient,
  type EventFrameSource,
} from "./resumable.ts";
import type { EventDelivery } from "./ports.ts";

class RecordingFrameSource implements EventFrameSource {
  readonly cursors: number[] = [];
  readonly #listeners = new Set<(frame: unknown) => void>();

  connect(cursor: number, listener: (frame: unknown) => void): () => void {
    this.cursors.push(cursor);
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  emit(frame: unknown): void {
    for (const listener of this.#listeners) {
      listener(frame);
    }
  }
}

function eventAt(sequence: number): Readonly<Record<string, unknown>> {
  const example = RUNTIME_EVENT_EXAMPLES.find(
    (candidate) => candidate.event["sequence"] === sequence,
  );
  assert.ok(example);
  return example.event;
}

function wireEvent(event: Readonly<Record<string, unknown>>): unknown {
  return { kind: "event", event };
}

test("resumable client orders, deduplicates, and reconnects from its cursor", () => {
  const source = new RecordingFrameSource();
  const client = new ResumableEventStreamClient("run_demo_0001", source);
  const deliveries: EventDelivery[] = [];
  client.subscribe((delivery) => {
    deliveries.push(delivery);
  });

  client.connect();
  source.emit(wireEvent(eventAt(1)));
  source.emit(wireEvent(eventAt(3)));

  assert.deepEqual(
    deliveries.map((delivery) => delivery.kind),
    ["event", "gap"],
  );
  assert.equal(client.cursor("run_demo_0001"), 1);

  source.emit(wireEvent(eventAt(2)));
  assert.deepEqual(
    deliveries.map((delivery) => delivery.kind),
    ["event", "gap", "event", "event"],
  );
  assert.equal(client.cursor("run_demo_0001"), 3);

  source.emit(wireEvent(eventAt(2)));
  source.emit(wireEvent({ ...eventAt(1), aggregateId: "run_other" }));
  assert.equal(deliveries.length, 4);

  client.reconnect();
  assert.deepEqual(source.cursors, [0, 3]);
  source.emit(wireEvent(eventAt(3)));
  assert.equal(deliveries.length, 4);
});

test("resumable client turns malformed wire values into safe diagnostics", () => {
  const source = new RecordingFrameSource();
  const client = new ResumableEventStreamClient("run_demo_0001", source);
  const deliveries: EventDelivery[] = [];
  client.subscribe((delivery) => {
    deliveries.push(delivery);
  });
  client.connect();

  source.emit({ kind: "event", event: { schemaVersion: 1 } });
  source.emit({ kind: "unexpected", value: "not forwarded" });

  assert.deepEqual(
    deliveries.map((delivery) => delivery.kind),
    ["undecodable", "undecodable"],
  );
  assert.equal(deliveries[0]?.kind, "undecodable");
});
