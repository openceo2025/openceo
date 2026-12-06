import assert from "node:assert/strict";
import { test } from "node:test";

import type { RuntimeEventEnvelope } from "@openceo/contracts";
import type { EventDelivery } from "../client/ports.ts";
import { initialOfficeState, reduceOffice } from "./projection.ts";

/**
 * Who did the work.
 *
 * A run is executed by an employment: one model persona working through one
 * paying agency (ADR 0038). The stream says which, and the office needs that to
 * put the right figure at the right desk — two employments of the same model
 * are two people, and only the attribution tells them apart.
 *
 * The field is optional on purpose. Events recorded before it existed are still
 * valid, and the office has to read them as work nobody is named for rather
 * than refusing them (INV-013).
 */

function envelope(
  sequence: number,
  employmentId: string | null,
): RuntimeEventEnvelope {
  const base = {
    schemaVersion: 1 as const,
    eventId: `evt_attr_${String(sequence).padStart(4, "0")}`,
    eventType: "file.written",
    aggregateType: "run" as const,
    aggregateId: "run_attr_0001",
    sequence,
    occurredAt: "2026-08-23T00:00:00.000Z",
    recordedAt: "2026-08-23T00:00:00.100Z",
    correlationId: "corr_attr_0001",
    causationId: "activity_attr_0001",
    traceId: "00000000000000000000000000000001",
    source: "sandbox" as const,
    visibility: "user" as const,
    payload: {
      projectRelativePath: "src/office/scene.ts",
      operation: "created",
      contentIncluded: false,
      contentDigest:
        "sha256:0000000300000003000000030000000300000003000000030000000300000003",
    },
  };
  return employmentId === null ? base : { ...base, employmentId };
}

const delivered = (
  sequence: number,
  employmentId: string | null,
): EventDelivery => ({
  kind: "event",
  event: envelope(sequence, employmentId) as never,
});

test("a delivered event says which employment produced it", () => {
  const state = reduceOffice(initialOfficeState(), delivered(1, "emp_0001"));
  assert.equal(state.employmentId, "emp_0001");
  assert.equal(state.timeline[0]?.employmentId, "emp_0001");
});

test("the same model through two agencies stays two people", () => {
  // Nothing in the stream names the model, and that is the point: two
  // employments of Claude Sonnet 5 differ by who pays for them, so the office
  // has to key on the employment and never on the persona.
  const first = reduceOffice(initialOfficeState(), delivered(1, "emp_pro"));
  const second = reduceOffice(initialOfficeState(), delivered(1, "emp_api"));

  assert.notEqual(first.employmentId, second.employmentId);
  assert.equal(first.timeline[0]?.employmentId, "emp_pro");
  assert.equal(second.timeline[0]?.employmentId, "emp_api");
});

test("an event with no employment is work nobody is named for", () => {
  const state = reduceOffice(initialOfficeState(), delivered(1, null));
  assert.equal(state.employmentId, null, "it must not invent an attribution");
  assert.equal(state.timeline[0]?.employmentId, null);
  assert.equal(state.diagnostics.length, 0, "and it is not a fault");
  assert.equal(state.reducedThrough, 1, "the office still advances");
});

test("an unattributed event does not erase who was working", () => {
  // The Control Plane emits about itself. That says nothing about whether the
  // employment stopped, so the office keeps the last thing it was told.
  const working = reduceOffice(initialOfficeState(), delivered(1, "emp_0001"));
  const after = reduceOffice(working, delivered(2, null));
  assert.equal(after.employmentId, "emp_0001");
  assert.equal(
    after.timeline[1]?.employmentId,
    null,
    "the event still says nothing",
  );
});

test("the golden traces attribute every event they carry", async () => {
  // The slice runs one employment, so a trace that lost the field would mean
  // the attribution stopped flowing somewhere between the workflow and here.
  const { readFileSync } = await import("node:fs");
  const trace = JSON.parse(
    readFileSync(
      new URL("../../../../fixtures/slice/v1/success.json", import.meta.url),
      "utf8",
    ),
  ) as { events: readonly { employmentId?: string }[] };

  assert.ok(trace.events.length > 0, "the trace carries no events");
  for (const event of trace.events) {
    assert.ok(
      event.employmentId,
      "an event in the golden trace names no employment",
    );
  }
});
