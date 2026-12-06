import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { decodeRuntimeEvent } from "@openceo/contracts";
import type { EventDelivery } from "../client/ports.ts";
import { initialOfficeState, reduceOfficeAll } from "./projection.ts";
import { sceneDirectiveFor } from "./scene-model.ts";

/**
 * The office side of the offline vertical slice.
 *
 * The traces under `fixtures/slice/v1/` were produced by actually running the
 * slice — a command through the HTTP boundary, the workflow, the fake agent
 * inside the fake sandbox — and committed. Reducing them here is what makes
 * "the events this system publishes are the events the office can read" a
 * checked statement rather than an assumption held by two packages
 * independently.
 *
 * If either side changes, one of these fails: the producer through
 * `fixtures:check`, the consumer through this file.
 */

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "..",
);

interface SliceTrace {
  readonly scenario: string;
  readonly events: readonly unknown[];
  readonly workflow: { readonly status: string } | null;
  readonly artifactProduced: boolean;
}

function sliceTrace(scenario: string): SliceTrace {
  const file = path.join(
    repositoryRoot,
    "fixtures",
    "slice",
    "v1",
    `${scenario}.json`,
  );
  return JSON.parse(fs.readFileSync(file, "utf8")) as SliceTrace;
}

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

function office(scenario: string) {
  return reduceOfficeAll(
    initialOfficeState(),
    deliveriesOf(sliceTrace(scenario).events),
  );
}

test("the successful slice projects an office that finished with an artifact", () => {
  const state = office("success");
  assert.equal(state.activity, "finished");
  assert.equal(state.replayNeeded, false);
  assert.deepEqual(state.diagnostics, []);
  assert.equal(state.artifacts.length, 1);
  assert.equal(state.reducedThrough, sliceTrace("success").events.length);
});

test("the approval slice shows the pause in words and then clears it", () => {
  const deliveries = deliveriesOf(sliceTrace("approval-required").events);
  const requestedAt = deliveries.findIndex(
    (delivery) =>
      delivery.kind === "event" &&
      delivery.event.eventType === "approval.requested",
  );
  assert.ok(requestedAt >= 0);

  const paused = reduceOfficeAll(
    initialOfficeState(),
    deliveries.slice(0, requestedAt + 1),
  );
  assert.equal(paused.activity, "waiting_for_approval");
  assert.ok(
    sceneDirectiveFor(paused, { prefersReducedMotion: false }).mirror.includes(
      "An approval is waiting for you.",
    ),
  );

  const resolved = reduceOfficeAll(initialOfficeState(), deliveries);
  assert.equal(resolved.approvalPending, null);
  assert.equal(resolved.activity, "finished");
  assert.equal(resolved.artifacts.length, 1);
});

test("a rejected approval leaves the office failed and empty-handed", () => {
  const state = office("approval-rejected");
  assert.equal(state.activity, "failed");
  assert.deepEqual(state.artifacts, []);
  assert.equal(sliceTrace("approval-rejected").artifactProduced, false);
});

test("a resent command projects exactly the same office", () => {
  assert.deepEqual(office("duplicate-command"), office("success"));
});

test("a redelivered event does not move the office twice", () => {
  const repeated = office("duplicate-event");
  const clean = office("success");
  assert.deepEqual(repeated, clean);
});

test("an abandoned agent shows the work that did happen, then the failure", () => {
  const state = office("agent-failure");
  assert.equal(state.activity, "failed");
  assert.deepEqual(state.artifacts, []);
  // The facts observed before the agent gave up are still projected: the office
  // should show less work, not no work.
  assert.ok(state.timeline.some((entry) => entry.activity === "reading"));
});

test("every golden trace decodes and reduces without a diagnostic", () => {
  for (const scenario of [
    "success",
    "approval-required",
    "approval-rejected",
    "duplicate-command",
    "duplicate-event",
    "agent-failure",
  ]) {
    const state = office(scenario);
    assert.deepEqual(state.diagnostics, [], scenario);
    assert.equal(state.replayNeeded, false, scenario);
  }
});

test("the mirror of every scenario is readable without a canvas", () => {
  for (const scenario of ["success", "approval-rejected", "agent-failure"]) {
    const mirror = sceneDirectiveFor(office(scenario), {
      prefersReducedMotion: true,
    }).mirror;
    assert.ok(mirror.length >= 1, scenario);
    assert.notEqual(mirror.at(0), "", scenario);
  }
});
