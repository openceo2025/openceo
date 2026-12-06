import assert from "node:assert/strict";
import { test } from "node:test";

import type { EventDelivery } from "../client/ports.ts";
import {
  emptyFloor,
  onTheFloor,
  reduceFloor,
  reduceFloorAll,
} from "./floor.ts";

/**
 * The whole office, from one stream.
 *
 * These fix what the floor is for: one figure per employment, several runs at
 * once showing as one busy person, and the delivery rules still decided per run
 * (ADR 0038, INV-004).
 */

let seq = 0;

function delivery(
  runId: string,
  employmentId: string | null,
  eventType: string,
  sequence: number,
): EventDelivery {
  seq += 1;
  const payloads: Record<string, Record<string, unknown>> = {
    "file.written": {
      projectRelativePath: "src/a.ts",
      operation: "created",
      contentIncluded: false,
      contentDigest:
        "sha256:0000000300000003000000030000000300000003000000030000000300000003",
    },
    "context.read": {
      resourceKind: "work_item",
      resourceRef: "work_item_demo_0001",
      contentDigest: null,
    },
    "run.completed": {
      workItemId: "work-item-demo-0001",
      attempt: 1,
      durationMilliseconds: 10,
    },
  };
  const envelope = {
    schemaVersion: 1 as const,
    eventId: `evt_floor_${String(seq).padStart(4, "0")}`,
    eventType,
    aggregateType: "run" as const,
    aggregateId: runId,
    sequence,
    occurredAt: "2026-08-23T00:00:00.000Z",
    recordedAt: "2026-08-23T00:00:00.100Z",
    correlationId: "corr_floor_0001",
    causationId: "activity_floor_0001",
    traceId: "00000000000000000000000000000001",
    source: "sandbox" as const,
    visibility: "user" as const,
    payload: payloads[eventType] ?? {},
    ...(employmentId === null ? {} : { employmentId }),
  };
  return { kind: "event", event: envelope as never };
}

test("an employment holding two runs is one figure, and it is busy", () => {
  const floor = reduceFloorAll(emptyFloor(), [
    delivery("run_a", "emp-opus", "file.written", 1),
    delivery("run_b", "emp-opus", "context.read", 1),
  ]);

  assert.equal(floor.employments.length, 1, "one person, not two");
  const opus = onTheFloor(floor, "emp-opus");
  assert.ok(opus);
  assert.equal(opus.load, 2, "two runs in flight is busy");
  assert.equal(opus.runs.length, 2);
});

test("one run in flight is not busy", () => {
  const floor = reduceFloor(
    emptyFloor(),
    delivery("run_a", "emp-opus", "file.written", 1),
  );
  assert.equal(onTheFloor(floor, "emp-opus")?.load, 1);
});

test("the same model through two agencies is two figures", () => {
  // The stream names employments, never models. A floor keyed on the persona
  // would merge these two into one and halve the office.
  const floor = reduceFloorAll(emptyFloor(), [
    delivery("run_a", "emp-sonnet-pro", "file.written", 1),
    delivery("run_b", "emp-sonnet-api", "file.written", 1),
  ]);

  assert.equal(floor.employments.length, 2);
  assert.equal(onTheFloor(floor, "emp-sonnet-pro")?.load, 1);
  assert.equal(onTheFloor(floor, "emp-sonnet-api")?.load, 1);
});

test("a finished run stops counting but stays on the record", () => {
  const floor = reduceFloorAll(emptyFloor(), [
    delivery("run_a", "emp-opus", "file.written", 1),
    delivery("run_b", "emp-opus", "file.written", 1),
    delivery("run_a", "emp-opus", "run.completed", 2),
  ]);

  const opus = onTheFloor(floor, "emp-opus");
  assert.ok(opus);
  assert.equal(opus.load, 1, "only the unfinished run counts as work");
  assert.equal(opus.runs.length, 2, "what they just did is still readable");
  assert.equal(opus.runs.find((run) => run.runId === "run_a")?.finished, true);
});

test("the figure shows the run it most recently picked up", () => {
  // Somebody can only stand in one place. The newest live run is the honest
  // answer to what they are doing; the rest is what makes them look busy.
  const floor = reduceFloorAll(emptyFloor(), [
    delivery("run_a", "emp-opus", "file.written", 1),
    delivery("run_b", "emp-opus", "context.read", 1),
  ]);
  assert.equal(onTheFloor(floor, "emp-opus")?.activity, "reading");
});

test("every run keeps its own sequence, so one gap is one run's gap", () => {
  const floor = reduceFloorAll(emptyFloor(), [
    delivery("run_a", "emp-opus", "file.written", 1),
    delivery("run_b", "emp-haiku", "file.written", 1),
    // run_b jumps a sequence; run_a is untouched by it.
    delivery("run_b", "emp-haiku", "file.written", 3),
  ]);

  assert.equal(floor.replayNeeded, true, "the floor asks for a replay");
  assert.equal(floor.runs["run_a"]?.replayNeeded, false);
  assert.equal(floor.runs["run_b"]?.replayNeeded, true);
});

test("a redelivered event does not make somebody busier", () => {
  const twice = [
    delivery("run_a", "emp-opus", "file.written", 1),
    delivery("run_a", "emp-opus", "file.written", 1),
  ];
  const floor = reduceFloorAll(emptyFloor(), twice);
  assert.equal(onTheFloor(floor, "emp-opus")?.load, 1);
  assert.equal(onTheFloor(floor, "emp-opus")?.runs.length, 1);
});

test("identical ordered streams produce identical floors", () => {
  const stream = [
    delivery("run_a", "emp-opus", "context.read", 1),
    delivery("run_b", "emp-sonnet", "file.written", 1),
    delivery("run_a", "emp-opus", "file.written", 2),
    delivery("run_a", "emp-opus", "run.completed", 3),
  ];
  const first = reduceFloorAll(emptyFloor(), stream);
  const second = reduceFloorAll(emptyFloor(), stream);
  assert.deepEqual(first.employments, second.employments);
  assert.deepEqual(first.artifacts, second.artifacts);
});

test("work nobody is named for stays counted but takes no desk", () => {
  const floor = reduceFloor(
    emptyFloor(),
    delivery("run_x", null, "file.written", 1),
  );
  assert.equal(floor.employments.length, 0, "it cannot be drawn at a desk");
  assert.equal(floor.delivered, 1, "and it still arrived");
  assert.equal(floor.runs["run_x"]?.activity, "typing");
});
