import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decodeRuntimeEvent } from "@openceo/contracts";
import type { EventDelivery } from "../client/ports.ts";
import {
  initialOfficeState,
  OFFICE_ACTIVITIES,
  reduceOffice,
  reduceOfficeAll,
} from "./projection.ts";
import { sceneDirectiveFor, STATIONS } from "./scene-model.ts";

/**
 * The projection is checked against the committed traces rather than against
 * events invented here.
 *
 * `fixtures/traces/v1/` is what `TST-001` produced, and it is the same input
 * the workflow and agent tests use. Reducing the recorded stream is the closest
 * an offline test gets to "this is what the office would have shown", and it
 * means a change to the event vocabulary breaks one shared fixture instead of
 * five private copies of it.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
);

interface Trace {
  readonly name: string;
  readonly events: readonly unknown[];
}

function trace(name: string): Trace {
  const file = path.join(
    repositoryRoot,
    "fixtures",
    "traces",
    "v1",
    `${name}.json`,
  );
  return JSON.parse(fs.readFileSync(file, "utf8")) as Trace;
}

/** Turns wire values into deliveries the way a client would. */
function deliveriesOf(events: readonly unknown[]): EventDelivery[] {
  return events.map((value) => {
    const decoded = decodeRuntimeEvent(value);
    if (decoded.kind === "event") {
      return { kind: "event", event: decoded.event };
    }
    if (decoded.kind === "unknown_event_type") {
      return {
        kind: "unknown_type",
        envelope: decoded.envelope,
        diagnostic: decoded.diagnostic,
      };
    }
    return { kind: "undecodable", diagnostic: decoded.diagnostic };
  });
}

function reduceTrace(name: string) {
  return reduceOfficeAll(
    initialOfficeState(),
    deliveriesOf(trace(name).events),
  );
}

test("the same ordered stream always produces the same state", () => {
  const first = reduceTrace("happy-path");
  const second = reduceTrace("happy-path");
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify(first), JSON.stringify(second));
});

test("a complete run ends finished, with every event reduced in order", () => {
  const state = reduceTrace("happy-path");
  assert.equal(state.activity, "finished");
  assert.equal(state.runId, "run_demo_0001");
  assert.equal(state.reducedThrough, 8);
  assert.equal(state.replayNeeded, false);
  assert.deepEqual(
    state.timeline.map((entry) => entry.sequence),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
  assert.deepEqual(state.diagnostics, []);
  assert.equal(state.artifacts.length, 1);
});

test("an approval trace shows the pause and then clears it", () => {
  const events = trace("approval-required").events;
  const deliveries = deliveriesOf(events);

  const paused = reduceOfficeAll(initialOfficeState(), deliveries.slice(0, 3));
  assert.equal(paused.activity, "waiting_for_approval");
  assert.equal(paused.approvalPending, "approval_demo_01");

  const resolved = reduceOfficeAll(initialOfficeState(), deliveries);
  assert.equal(resolved.approvalPending, null);
  assert.equal(resolved.activity, "finished");
});

test("a duplicate event is a no-op", () => {
  const duplicate = reduceTrace("duplicate-delivery");
  const happy = reduceTrace("happy-path");

  // The traces differ by one repeated delivery and must reduce to the same
  // state: reducing it twice would double a counter nobody would notice.
  assert.deepEqual(duplicate.timeline, happy.timeline);
  assert.equal(duplicate.reducedThrough, happy.reducedThrough);
  assert.deepEqual(duplicate.artifacts, happy.artifacts);
});

test("a gap asks for a replay and does not advance past what was not seen", () => {
  const state = reduceTrace("sequence-gap");

  assert.equal(state.replayNeeded, true);
  assert.equal(
    state.reducedThrough,
    3,
    "the cursor stops at the last contiguous sequence",
  );
  assert.deepEqual(state.pendingSequences, [5, 6, 7, 8]);
  assert.ok(state.diagnostics.some((entry) => entry.startsWith("gap before")));
  // Nothing after the gap is reduced, so the office is visibly behind rather
  // than quietly wrong.
  assert.equal(state.activity, "running_command");
});

test("an unsupported version is a diagnostic and leaves the office behind", () => {
  const state = reduceTrace("unsupported-version");

  // It does not crash, and the reason is recorded.
  assert.ok(
    state.diagnostics.some((entry) => entry.startsWith("undecodable:")),
    state.diagnostics.join(","),
  );

  // A value from an unsupported version cannot be trusted to say where it sits
  // in the sequence, so the cursor stops at the last event that could be read
  // and everything after it registers as a gap. Being visibly behind is the
  // honest outcome; advancing past an event nobody could read would make the
  // office quietly wrong instead.
  assert.equal(state.reducedThrough, 3);
  assert.equal(state.timeline.length, 3);
  assert.equal(state.replayNeeded, true);
  assert.deepEqual(state.pendingSequences, [5, 6, 7, 8]);
});

test("an unknown event type renders as neutral activity and keeps its place", () => {
  const state = reduceOfficeAll(initialOfficeState(), [
    {
      kind: "unknown_type",
      envelope: {
        schemaVersion: 1,
        eventId: "evt_test_0001",
        eventType: "telepathy.happened",
        aggregateType: "run",
        aggregateId: "run_demo_0001",
        sequence: 1,
        occurredAt: "2026-08-09T00:00:00.000Z",
        recordedAt: "2026-08-09T00:00:00.100Z",
        correlationId: "corr_demo_0001",
        causationId: "activity_demo_0001",
        traceId: "00000000000000000000000000000001",
        source: "sandbox",
        visibility: "user",
        payload: {},
      },
      diagnostic: { reason: "unknown_event_type", paths: ["/eventType"] },
    },
  ]);

  assert.equal(state.activity, "unknown");
  assert.equal(state.reducedThrough, 1, "it still occupies its sequence");
  assert.equal(state.timeline.at(0)?.label, "Unrecognised activity");
});

test("a reconnect replays from the cursor and reaches the same state", () => {
  const deliveries = deliveriesOf(trace("happy-path").events);
  const beforeDisconnect = reduceOfficeAll(
    initialOfficeState(),
    deliveries.slice(0, 4),
  );

  // What a resumed subscription sends: everything from the cursor onward, with
  // the last few repeated because delivery is at-least-once.
  const resumed = reduceOfficeAll(beforeDisconnect, deliveries.slice(2));
  assert.deepEqual(resumed, reduceTrace("happy-path"));
});

test("no label is built from payload content a producer could choose", () => {
  const state = reduceTrace("happy-path");
  for (const entry of state.timeline) {
    assert.equal(entry.label.length <= 80, true, entry.label);
  }
  // A digest is evidence, not display text, and must never reach a label.
  assert.equal(
    state.timeline.some((entry) => entry.label.includes("sha256:")),
    false,
  );
});

test("every activity has a presentation and every station is reachable", () => {
  const used = new Set<string>();
  for (const activity of OFFICE_ACTIVITIES) {
    const directive = sceneDirectiveFor(
      { ...initialOfficeState(), activity },
      { prefersReducedMotion: false },
    );
    assert.equal(typeof directive.presentation.announcement, "string");
    assert.notEqual(directive.presentation.announcement, "");
    assert.ok(
      (STATIONS as readonly string[]).includes(directive.presentation.station),
      activity,
    );
    used.add(directive.presentation.station);
  }
  assert.equal(used.size >= 4, true, "the office would have unused stations");
});

test("reduced motion changes the motion flag and nothing else", () => {
  const state = reduceTrace("happy-path");
  const moving = sceneDirectiveFor(state, { prefersReducedMotion: false });
  const still = sceneDirectiveFor(state, { prefersReducedMotion: true });

  assert.equal(moving.motion, true);
  assert.equal(still.motion, false);
  // The information must not depend on the animation.
  assert.deepEqual(still.presentation, moving.presentation);
  assert.deepEqual(still.mirror, moving.mirror);
});

test("the mirror states every essential condition in words", () => {
  const behind = reduceTrace("sequence-gap");
  const mirror = sceneDirectiveFor(behind, {
    prefersReducedMotion: false,
  }).mirror;

  assert.ok(mirror.some((line) => line.includes("missing")));
  assert.ok(mirror.some((line) => line.includes("Unreadable updates")));
  assert.equal(mirror.length >= 2, true);
});

test("reducing is pure: the input state is never modified", () => {
  const before = initialOfficeState();
  const snapshot = JSON.stringify(before);
  reduceOffice(before, {
    kind: "undecodable",
    diagnostic: { reason: "not_an_object", paths: [] },
  });
  assert.equal(JSON.stringify(before), snapshot);
});
