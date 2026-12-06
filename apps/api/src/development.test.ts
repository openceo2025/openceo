import assert from "node:assert/strict";
import { after, test } from "node:test";
import type { Configuration } from "@openceo/config";

import {
  DEVELOPMENT_ACTOR_ID,
  DEVELOPMENT_COMPANY_ID,
  DEVELOPMENT_PROJECT_ID,
  buildDevelopmentServer,
} from "./development.ts";
import type { DevelopmentServer } from "./development.ts";

/**
 * What a browser gets from the development server.
 *
 * These drive the real route with `inject`, which exercises the whole request
 * path without binding a socket, so the normal test path stays offline
 * (INV-018). What they fix is that the office has something real to subscribe
 * to: the run is started by a command, the events are the workflow's own, and
 * the stream hands them out under the delivery rules.
 */

const configuration: Configuration = {
  profile: "test",
  authentication: "fake",
  adapters: { agentRuntime: "fake", sandbox: "fake", workflow: "fake" },
};

const headers = {
  "x-openceo-actor": DEVELOPMENT_ACTOR_ID,
  "x-openceo-company": DEVELOPMENT_COMPANY_ID,
} as const;

const servers: DevelopmentServer[] = [];
function server(): DevelopmentServer {
  const built = buildDevelopmentServer({ configuration, release: "test" });
  servers.push(built);
  return built;
}

after(async () => {
  for (const one of servers) await one.close();
});

/**
 * Subscribes, lets the replay arrive, then closes the stream so the response
 * finishes.
 *
 * A subscription stays open by design — that is the point of it — so a test
 * that awaited the response without closing would wait for a heartbeat
 * timeout. Closing is what a browser navigating away does.
 */
async function frames(
  built: DevelopmentServer,
  runId: string,
  consumerId: string,
): Promise<{ kind: string; event?: Record<string, unknown> }[]> {
  const responded = built.app.inject({
    method: "GET",
    url: `/v1/events?companyId=${DEVELOPMENT_COMPANY_ID}&projectId=${DEVELOPMENT_PROJECT_ID}&aggregateType=run&aggregateId=${runId}&consumerId=${consumerId}`,
    headers,
  });
  await new Promise((resolve) => setTimeout(resolve, 20));
  built.events.close();
  const response = await responded;
  assert.equal(response.statusCode, 200);
  return response.body
    .split("\n")
    .filter((line) => line.trim() !== "")
    .map(
      (line) =>
        JSON.parse(line) as { kind: string; event?: Record<string, unknown> },
    );
}

/** Waits until the workflow has published, without waiting on a clock. */
async function settle(built: DevelopmentServer): Promise<void> {
  for (let turn = 0; turn < 50 && built.store.size === 0; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  for (let turn = 0; turn < 20; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test("a command starts a run and the workflow publishes its facts", async () => {
  const built = server();
  const runId = await built.start();
  assert.ok(runId, "the command was accepted and named a run");
  await settle(built);
  assert.ok(built.store.size > 0, "the workflow published something");
});

test("the stream refuses a subscriber who has not said who they are", async () => {
  const built = server();
  const response = await built.app.inject({
    method: "GET",
    url: "/v1/events?companyId=c&projectId=p&aggregateType=run&aggregateId=r&consumerId=x",
  });
  assert.equal(response.statusCode, 403);
});

test("the stream refuses a subscriber from another company", async () => {
  // An aggregate identifier is not a tenant boundary. Guessing a run id must
  // not be a way into somebody else's office.
  const built = server();
  const response = await built.app.inject({
    method: "GET",
    url: `/v1/events?companyId=company_other_01&projectId=${DEVELOPMENT_PROJECT_ID}&aggregateType=run&aggregateId=run_000001&consumerId=x`,
    headers,
  });
  assert.equal(response.statusCode, 403);
});

test("a subscriber is replayed the run that already happened", async () => {
  // The office usually connects after the work started. A stream that only
  // pushed live values would show that office nothing at all.
  const built = server();
  const runId = await built.start();
  assert.ok(runId);
  await settle(built);

  const delivered = (await frames(built, runId, "office-test-01")).filter(
    (frame) => frame.kind === "event",
  );
  assert.ok(delivered.length > 0, "the run's events were replayed");
  for (const frame of delivered) {
    assert.equal(
      frame.event?.["aggregateId"],
      runId,
      "every replayed event belongs to the run that was asked for",
    );
  }
});

test("every replayed event names the employment that did the work", async () => {
  // The office draws a figure per employment (ADR 0038). An event with no
  // employment is work it cannot stand anybody up for.
  const built = server();
  const runId = await built.start();
  assert.ok(runId);
  await settle(built);

  const delivered = (await frames(built, runId, "office-test-02")).filter(
    (frame) => frame.kind === "event",
  );
  assert.ok(delivered.length > 0);
  for (const frame of delivered) {
    assert.ok(
      frame.event?.["employmentId"],
      "an event with no employment cannot be drawn at a desk",
    );
  }
});

test("sequences arrive contiguous, so the office reads no gap", async () => {
  const built = server();
  const runId = await built.start();
  assert.ok(runId);
  await settle(built);

  const read = await frames(built, runId, "office-test-03");
  assert.deepEqual(
    read.filter((frame) => frame.kind === "gap"),
    [],
    "a development server that opens with a gap is a broken cursor",
  );
  const sequences = read
    .filter((frame) => frame.kind === "event")
    .map((frame) => frame.event?.["sequence"]);
  assert.deepEqual(
    sequences,
    sequences.map((_, index) => index + 1),
  );
});

test("the office reads the same run twice the same way", async () => {
  // Two consumers, one stream: identical ordered deliveries. A cursor kept
  // per consumer is what makes that true, and it is what INV-004 asks for.
  const built = server();
  const runId = await built.start();
  assert.ok(runId);
  await settle(built);

  const first = await frames(built, runId, "office-test-04");
  const second = await frames(built, runId, "office-test-05");
  assert.deepEqual(
    first
      .filter((one) => one.kind === "event")
      .map((one) => one.event?.["eventId"]),
    second
      .filter((one) => one.kind === "event")
      .map((one) => one.event?.["eventId"]),
  );
});
