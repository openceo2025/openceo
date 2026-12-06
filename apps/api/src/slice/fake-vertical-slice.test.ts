import assert from "node:assert/strict";
import test from "node:test";
import { decodeRuntimeEvent } from "@openceo/contracts";
import { runSlice, SLICE_SCENARIOS } from "./scenario.ts";

/**
 * The complete offline slice: command, run, and the events it publishes.
 *
 * Where the office side is checked is deliberate. This test does not import the
 * projection from `apps/web`: a cross-package relative import would defeat the
 * boundary rules, and copying the reducer here would answer an easier question
 * than the one that matters. Instead the traces produced here are committed
 * under `fixtures/slice/v1/`, and `apps/web` reduces those same bytes. The
 * fixture is the seam, so neither side can drift without the other failing.
 */

test("a command flows through to a completed run and a projected office", async () => {
  const trace = await runSlice("success");

  const accepted = trace.commandResults.at(0);
  assert.equal(accepted?.result.outcome, "accepted");
  assert.equal(trace.workflow?.status, "completed");

  // Every event this system produced is one the published contract accepts.
  for (const event of trace.events) {
    assert.equal(
      decodeRuntimeEvent(event).kind,
      "event",
      JSON.stringify(decodeRuntimeEvent(event)),
    );
  }
  assert.deepEqual(
    trace.events.map((event) => event["eventType"]),
    [
      "context.read",
      "file.written",
      "command.started",
      "command.completed",
      "build.started",
      "build.completed",
      "artifact.produced",
      "run.completed",
    ],
  );

  // Contiguous from one, so a consumer can reduce it without a replay.
  assert.deepEqual(
    trace.events.map((event) => event["sequence"]),
    [1, 2, 3, 4, 5, 6, 7, 8],
  );
});

test("every event carries the correlation identifier of the command", async () => {
  const trace = await runSlice("success");
  const correlationIds = new Set(
    trace.events.map((event) => event["correlationId"]),
  );
  assert.deepEqual([...correlationIds], ["corr_demo_0001"]);
  assert.equal(trace.commandResults.at(0)?.correlationId, "corr_demo_0001");
});

test("an approval pauses the run and completes it once granted", async () => {
  const trace = await runSlice("approval-required");

  assert.equal(trace.workflow?.status, "completed");
  assert.equal(trace.artifactProduced, true);
  const types = trace.events.map((event) => event["eventType"]);
  assert.ok(types.includes("approval.requested"));
  assert.ok(types.includes("approval.resolved"));
  assert.ok(
    types.indexOf("approval.resolved") < types.indexOf("artifact.produced"),
    "the artifact must not exist before the approval that gates it",
  );
});

test("a rejected approval stops the run and produces no artifact", async () => {
  const trace = await runSlice("approval-rejected");

  assert.equal(trace.workflow?.status, "failed");
  assert.equal(trace.workflow?.failureCode, "APPROVAL_REJECTED");
  assert.equal(
    trace.artifactProduced,
    false,
    "a refused approval must leave no effect behind",
  );
  assert.equal(
    trace.events.some((event) => event["eventType"] === "release.published"),
    false,
  );
  assert.equal(trace.events.at(-1)?.["eventType"], "run.failed");
});

test("a resent command creates no second run and no second set of events", async () => {
  const single = await runSlice("success");
  const resent = await runSlice("duplicate-command");

  assert.equal(resent.commandResults.at(0)?.result.outcome, "accepted");
  assert.equal(resent.commandResults.at(1)?.result.outcome, "duplicate");

  const first = resent.commandResults.at(0);
  const second = resent.commandResults.at(1);
  assert.ok(first !== undefined && second !== undefined);
  if (
    first.result.outcome !== "rejected" &&
    second.result.outcome !== "rejected"
  ) {
    assert.equal(second.result.aggregateId, first.result.aggregateId);
  }

  // The second command must not have produced a single extra event.
  assert.deepEqual(
    resent.events.map((event) => event["eventType"]),
    single.events.map((event) => event["eventType"]),
  );
});

test("a redelivered event repeats identity, so a consumer can drop it", async () => {
  const clean = await runSlice("success");
  const repeated = await runSlice("duplicate-event");

  assert.equal(repeated.events.length, clean.events.length + 1);

  // The redelivery is byte-identical and carries the same event identifier and
  // sequence, which is what makes deduplication possible at all (INV-004).
  // What the office does with it is checked in `apps/web` against this trace.
  const identifiers = repeated.events.map((event) => event["eventId"]);
  assert.equal(
    new Set(identifiers).size,
    identifiers.length - 1,
    "exactly one identifier must appear twice",
  );
});

test("an agent that does not finish fails the run and records why", async () => {
  const trace = await runSlice("agent-failure");

  assert.equal(trace.workflow?.status, "failed");
  assert.equal(trace.workflow?.failureCode, "AGENT_DID_NOT_FINISH");
  assert.equal(trace.artifactProduced, false);

  // The facts the agent observed before giving up are still published: the
  // office should show less work, not no work.
  assert.ok(
    trace.events.some((event) => event["eventType"] === "context.read"),
  );
  assert.equal(
    trace.events.at(-1)?.["eventType"],
    "run.failed",
    "a failed run says so on the stream",
  );
});

test("no scenario emits a publication nobody confirmed", async () => {
  for (const scenario of SLICE_SCENARIOS) {
    const trace = await runSlice(scenario);
    assert.equal(
      trace.events.some((event) => event["eventType"] === "release.published"),
      false,
      scenario,
    );
  }
});

test("every scenario is byte-reproducible", async () => {
  for (const scenario of SLICE_SCENARIOS) {
    const first = await runSlice(scenario);
    const second = await runSlice(scenario);
    assert.equal(
      JSON.stringify(first),
      JSON.stringify(second),
      `${scenario} is not reproducible`,
    );
  }
});

test("no trace carries a workspace path or a credential-shaped value", async () => {
  for (const scenario of SLICE_SCENARIOS) {
    const serialized = JSON.stringify(await runSlice(scenario));
    // The sandbox root is a temporary directory whose name differs per machine
    // and per run. It must never reach a trace that is compared byte for byte.
    assert.equal(serialized.includes("openceo-slice-"), false, scenario);
    for (const pattern of [
      /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
      /\bsk-[A-Za-z0-9_-]{20,}\b/,
      /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
      /\bAKIA[0-9A-Z]{16}\b/,
    ]) {
      assert.equal(pattern.test(serialized), false, `${scenario} ${pattern}`);
    }
  }
});
