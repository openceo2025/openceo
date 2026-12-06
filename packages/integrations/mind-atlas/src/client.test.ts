import assert from "node:assert/strict";
import { test } from "node:test";

import { MindAtlasOverlayClient } from "./client.ts";
import type {
  EventDelivery,
  ObservedEmployment,
  OverlayStatus,
} from "./port.ts";
import { RecordingMindAtlasTransport } from "./recording.ts";
import type { RecordedRun } from "./recording.ts";

/**
 * The overlay, driven by a bridge that comes and goes.
 *
 * Time is manual here: a poll happens when a test says so. What these fix is
 * that the office sees Mind Atlas's work, sees it once, and that the overlay
 * never asks Mind Atlas for anything but a read (ADR 0044, INV-018).
 */

function run(
  runId: string,
  overrides: Record<string, unknown>,
  kinds: readonly Record<string, unknown>[],
  ends = true,
): RecordedRun {
  return {
    manifest: {
      runId,
      provider: "claude",
      status: "completed",
      model: "claude-opus-5",
      effort: "high",
      authMode: "subscription",
      requestNodeId: `node-request-${runId}`,
      createdAt: "2026-08-15T01:00:00.000Z",
      completedAt: "2026-08-15T01:01:00.000Z",
      ...overrides,
    },
    events: kinds.map((fields, index) => ({
      schemaVersion: 1,
      eventId: `${runId}-${String(index + 1)}`,
      sequence: index + 1,
      runId,
      createdAt: new Date(
        Date.parse("2026-08-15T01:00:01.000Z") + index * 1000,
      ).toISOString(),
      ...fields,
    })),
    ends,
  };
}

const FINISHED = [
  { kind: "lifecycle", status: "running" },
  { kind: "message_delta", delta: "hello" },
  { kind: "lifecycle", status: "completed" },
];

interface Harness {
  readonly client: MindAtlasOverlayClient;
  readonly transport: RecordingMindAtlasTransport;
  readonly delivered: EventDelivery[];
  readonly statuses: OverlayStatus[];
  readonly rosters: (readonly ObservedEmployment[])[];
  poll(): Promise<void>;
}

async function settle(): Promise<void> {
  for (let turn = 0; turn < 40; turn += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

async function harness(runs: RecordedRun[]): Promise<Harness> {
  const transport = new RecordingMindAtlasTransport({ runs });
  let pending: (() => void) | null = null;
  const client = new MindAtlasOverlayClient({
    transport,
    setTimeout: (fire) => {
      pending = fire;
      return 1;
    },
    clearTimeout: () => {
      pending = null;
    },
  });
  const delivered: EventDelivery[] = [];
  const statuses: OverlayStatus[] = [];
  const rosters: (readonly ObservedEmployment[])[] = [];
  client.subscribe((delivery) => delivered.push(delivery));
  client.watch((status) => statuses.push(status));
  client.watchEmployments((roster) => rosters.push(roster));
  client.start();
  await settle();
  return {
    client,
    transport,
    delivered,
    statuses,
    rosters,
    async poll() {
      const fire = pending;
      pending = null;
      fire?.();
      await settle();
    },
  };
}

const kinds = (delivered: readonly EventDelivery[]) =>
  delivered.map((one) =>
    one.kind === "event" ? one.event.eventType : `(${one.kind})`,
  );

test("finished runs are replayed into the office as decoded events", async () => {
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
  ]);
  assert.deepEqual(kinds(h.delivered), [
    "agent.activity",
    "agent.activity",
    "run.completed",
  ]);
  assert.deepEqual(
    h.statuses.map((one) => one.kind),
    ["connecting", "connected"],
  );
  h.client.stop();
});

test("the overlay only ever reads", async () => {
  // No start, stop, approval, answer, or acknowledgement — reading a run here
  // must never clear the completion notice the owner sees in Mind Atlas.
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
    run(
      "aaaaaaaa-0000-0000-0000-000000000002",
      { status: "running" },
      FINISHED.slice(0, 2),
      false,
    ),
  ]);
  await h.poll();
  assert.ok(h.transport.requests.length > 0);
  for (const request of h.transport.requests) {
    assert.match(request, /^GET \/agent-runs/);
    assert.doesNotMatch(request, /ack|interrupt|approv|steer|handoff|reclaim/);
  }
  h.client.stop();
});

test("each employment is reported once, whatever the number of runs", async () => {
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
    run("aaaaaaaa-0000-0000-0000-000000000002", {}, FINISHED),
    run(
      "aaaaaaaa-0000-0000-0000-000000000003",
      { provider: "codex", authMode: "", model: "gpt-5.6-sol" },
      FINISHED,
    ),
  ]);
  const roster = h.rosters.at(-1) ?? [];
  assert.deepEqual(roster.map((one) => one.employmentId).sort(), [
    "ma.claude.subscription.claude-opus-5",
    "ma.codex.unrecorded.gpt-5.6-sol",
  ]);
  h.client.stop();
});

test("a run handed to a native application is counted, not drawn", async () => {
  const h = await harness([
    run(
      "aaaaaaaa-0000-0000-0000-000000000001",
      { status: "native_owned" },
      FINISHED,
    ),
  ]);
  assert.equal(h.client.handedOff, 1);
  assert.deepEqual(h.delivered, []);
  assert.ok(
    !h.transport.requests.some((one) => one.includes("/events")),
    "its events were never read",
  );
  h.client.stop();
});

test("a finished run is read once, however many polls list it", async () => {
  const id = "aaaaaaaa-0000-0000-0000-000000000001";
  const h = await harness([run(id, {}, FINISHED)]);
  await h.poll();
  await h.poll();
  assert.equal(
    h.transport.requests.filter((one) => one.includes(`${id}/events`)).length,
    1,
  );
  assert.equal(h.delivered.length, 3, "and delivered once");
  h.client.stop();
});

test("a new run appearing between polls is picked up", async () => {
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
  ]);
  h.transport.setRuns([
    run("aaaaaaaa-0000-0000-0000-000000000002", {}, FINISHED),
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
  ]);
  await h.poll();
  const runs = new Set(
    h.delivered.flatMap((one) =>
      one.kind === "event" ? [one.event.aggregateId] : [],
    ),
  );
  assert.equal(runs.size, 2);
  h.client.stop();
});

test("a dropped run resumes where it stopped and delivers nothing twice", async () => {
  const id = "aaaaaaaa-0000-0000-0000-000000000009";
  const firstHalf = [
    { kind: "lifecycle", status: "running" },
    { kind: "reasoning_summary", delta: "x" },
  ];
  const h = await harness([run(id, { status: "running" }, firstHalf, false)]);
  const before = h.delivered.length;

  h.transport.setRuns([
    run(id, { status: "completed" }, [
      ...firstHalf,
      { kind: "file_change" },
      { kind: "lifecycle", status: "completed" },
    ]),
  ]);
  await h.poll();

  assert.ok(
    h.transport.requests.includes(`GET /agent-runs/${id}/events?since=2`),
    "resumed from the source cursor",
  );
  assert.deepEqual(kinds(h.delivered.slice(before)), [
    "agent.activity",
    "run.completed",
  ]);
  const ids = h.delivered.flatMap((one) =>
    one.kind === "event" ? [one.event.eventId] : [],
  );
  assert.equal(new Set(ids).size, ids.length, "no event arrived twice");
  h.client.stop();
});

test("with Mind Atlas down the office says so, and fills once it is up", async () => {
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
  ]);
  h.client.stop();

  const down = new RecordingMindAtlasTransport({
    runs: [run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED)],
    unreachable: true,
  });
  let pending: (() => void) | null = null;
  const client = new MindAtlasOverlayClient({
    transport: down,
    setTimeout: (fire) => {
      pending = fire;
      return 1;
    },
    clearTimeout: () => {},
  });
  const statuses: OverlayStatus[] = [];
  const delivered: EventDelivery[] = [];
  client.watch((status) => statuses.push(status));
  client.subscribe((delivery) => delivered.push(delivery));
  client.start();
  await settle();
  for (let tick = 0; tick < 2; tick += 1) {
    const fire = pending as (() => void) | null;
    pending = null;
    fire?.();
    await settle();
  }
  assert.equal(
    statuses.at(-1)?.kind,
    "offline",
    "three failures read as offline",
  );
  assert.deepEqual(delivered, []);

  down.setUnreachable(false);
  const fire = pending as (() => void) | null;
  fire?.();
  await settle();
  assert.equal(statuses.at(-1)?.kind, "connected", "it kept looking");
  assert.equal(delivered.length, 3);
  client.stop();
});

test("stopping schedules nothing further", async () => {
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000001", {}, FINISHED),
  ]);
  h.client.stop();
  const before = h.transport.requests.length;
  await h.poll();
  assert.equal(h.transport.requests.length, before);
});

test("a run whose journal never says it ended is ended by Mind Atlas's closing frame", async () => {
  // Some finished runs carry no terminal lifecycle event in their journal. The
  // closing frame states the status; without honouring it, the office would
  // draw somebody as busy with work that stopped long ago.
  const h = await harness([
    run("aaaaaaaa-0000-0000-0000-000000000077", { status: "completed" }, [
      { kind: "lifecycle", status: "running" },
      { kind: "command_started", command: "x" },
    ]),
  ]);
  assert.deepEqual(kinds(h.delivered), [
    "agent.activity",
    "agent.activity",
    "run.completed",
  ]);
  h.client.stop();
});
