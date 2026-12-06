import assert from "node:assert/strict";
import { test } from "node:test";

import { iconFor, whereabouts } from "./places.ts";
import {
  DWELL_SECONDS,
  MAX_HOLD_SECONDS,
  MAX_PENDING,
  StepQueue,
} from "./step-queue.ts";

/**
 * The queue of steps (CO-008) and the picture for each (CO-008).
 *
 * Fixed here: every step handed over is shown, in order, each until the
 * employee has stood at its place for a moment; a list read twice queues
 * nothing new; a long backlog keeps the newest; and once the run is over the
 * rest is still shown before the employee goes back to their spot.
 */

function step(
  id: number,
  activity: string,
  extra: Record<string, unknown> = {},
) {
  return {
    schemaVersion: 1,
    eventId: `company:run-0001-aaaa:${String(id)}`,
    eventType: "agent.stepped",
    aggregateType: "run",
    aggregateId: "run-0001-aaaa",
    sequence: id,
    occurredAt: "2026-10-05T00:00:00.000Z",
    recordedAt: "2026-10-05T00:00:00.000Z",
    correlationId: "company-turn:t1",
    causationId: `company-event:run-0001-aaaa:${String(id)}`,
    traceId: "0123456789abcdef0123456789abcdef",
    source: "agent-runtime",
    employmentId: "e1-employee",
    visibility: "user",
    payload: {
      activity,
      tool: null,
      server: null,
      path: null,
      thought: null,
      ...extra,
    },
  };
}

test("each step is shown until the employee has stood there for a moment", () => {
  const queue = new StepQueue();
  queue.offer([step(1, "reading"), step(2, "running_command")]);
  assert.equal(queue.current(0, true)?.kind, "reading");
  // Still walking: the step stays.
  assert.equal(queue.current(1, true)?.kind, "reading");
  queue.arrived(1);
  assert.equal(queue.current(1 + DWELL_SECONDS - 0.01, true)?.kind, "reading");
  assert.equal(queue.current(1 + DWELL_SECONDS, true)?.kind, "running_command");
});

test("a step whose walk never ends is let go after a while", () => {
  const queue = new StepQueue();
  queue.offer([step(1, "reading"), step(2, "browsing_web")]);
  queue.current(0, true);
  assert.equal(queue.current(MAX_HOLD_SECONDS, true)?.kind, "browsing_web");
});

test("the same list read twice queues nothing new", () => {
  const queue = new StepQueue();
  queue.offer([step(1, "reading")]);
  queue.offer([step(1, "reading"), step(2, "running_command")]);
  queue.offer([step(1, "reading"), step(2, "running_command")]);
  assert.equal(queue.waiting, 2);
});

test("a long backlog keeps the newest steps", () => {
  const queue = new StepQueue();
  queue.offer(
    Array.from({ length: MAX_PENDING + 4 }, (_, index) =>
      step(index + 1, "reading", { path: `f${String(index + 1)}.md` }),
    ),
  );
  assert.equal(queue.waiting, MAX_PENDING);
});

test("after the run, the rest is shown and then the employee goes back", () => {
  const queue = new StepQueue();
  queue.offer([step(1, "reading"), step(2, "running_command")]);
  queue.current(0, true);
  queue.arrived(0);
  assert.equal(queue.current(DWELL_SECONDS, false)?.kind, "running_command");
  queue.arrived(DWELL_SECONDS);
  assert.equal(queue.current(DWELL_SECONDS * 2, false), null);
});

test("each kind of step has its own picture, and nothing to do has none", () => {
  const icon = (activity: string, extra: Record<string, unknown> = {}) =>
    iconFor(whereabouts(step(1, activity, extra)), "idle");
  assert.equal(icon("reading"), "book");
  assert.equal(icon("running_command"), "terminal");
  assert.equal(icon("browsing_web"), "globe");
  assert.equal(icon("using_mcp", { server: "slack" }), "chat");
  assert.equal(icon("using_mcp", { server: "google-drive" }), "cloud");
  assert.equal(icon("using_mcp", { server: "zz" }), "toolbox");
  assert.equal(icon("thinking"), "thinking");
  assert.equal(icon("responding"), "pen");
  assert.equal(icon("waiting_for_input"), "waiting");
  assert.equal(iconFor(whereabouts("junk"), "idle"), "unknown");
  assert.equal(iconFor(null, "thinking"), "thinking");
  assert.equal(iconFor(null, "idle"), null);
  assert.equal(iconFor(null, "failed"), null);
});
