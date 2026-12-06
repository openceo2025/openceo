import assert from "node:assert/strict";
import { test } from "node:test";

import {
  NdjsonEventStreamClient,
  RecordingStreamTransport,
  frameLine,
} from "@openceo/integration-stream";

import { FakeEventStreamClient } from "./fakes.ts";
import { liveStreamSettings } from "./live-stream.ts";
import type { EventDelivery } from "./ports.ts";

/**
 * One contract, two implementations.
 *
 * `EventStreamClient` is declared twice — in `ports.ts` for the office, and in
 * the adapter, which may not import from `apps/web` (ADR 0039, ADR 0041). Two
 * declarations drift, and the type system cannot see it, so this is what
 * watches them: the same wire values through both, and the same answers out.
 *
 * No socket is opened. The adapter reads a recorded script, exactly as it does
 * in its own package's tests (INV-018).
 */

const DIGEST =
  "sha256:0000000300000003000000030000000300000003000000030000000300000003";
const AGGREGATE = "run_demo_0001";

function envelope(
  sequence: number,
  eventId = `evt_demo_${String(sequence).padStart(4, "0")}`,
  eventType = "file.written",
): Record<string, unknown> {
  return {
    schemaVersion: 1,
    eventId,
    eventType,
    aggregateType: "run",
    aggregateId: AGGREGATE,
    sequence,
    occurredAt: "2026-08-24T00:00:00.000Z",
    recordedAt: "2026-08-24T00:00:00.100Z",
    correlationId: "corr_demo_0001",
    causationId: "activity_demo_0001",
    traceId: "00000000000000000000000000000001",
    source: "sandbox",
    visibility: "user",
    payload: {
      projectRelativePath: "src/a.ts",
      operation: "created",
      contentIncluded: false,
      contentDigest: DIGEST,
    },
  };
}

/** What a caller can observe, reduced to something two clients can be compared on. */
interface Observed {
  readonly kinds: readonly string[];
  readonly identifiers: readonly string[];
  readonly cursor: number;
}

function observe(
  delivered: readonly EventDelivery[],
  cursor: number,
): Observed {
  return {
    kinds: delivered.map((one) => one.kind),
    identifiers: delivered.map((one) =>
      one.kind === "event"
        ? one.event.eventId
        : one.kind === "unknown_type"
          ? one.envelope.eventId
          : one.kind,
    ),
    cursor,
  };
}

function throughFake(values: readonly Record<string, unknown>[]): Observed {
  const client = new FakeEventStreamClient();
  const delivered: EventDelivery[] = [];
  client.subscribe((delivery) => delivered.push(delivery));
  for (const value of values) client.deliver(value);
  return observe(delivered, client.cursor(AGGREGATE));
}

async function throughAdapter(
  values: readonly Record<string, unknown>[],
): Promise<Observed> {
  const client = new NdjsonEventStreamClient({
    transport: new RecordingStreamTransport({
      connections: [
        {
          lines: values.map((value) =>
            frameLine({ kind: "event", event: value }),
          ),
        },
      ],
    }),
    target: {
      companyId: "company-demo-0001",
      projectId: "project-demo-0001",
      aggregateType: "run",
      aggregateId: AGGREGATE,
      consumerId: "office-demo-0001",
    },
    backoffMilliseconds: [0],
    setTimeout: (fire) => {
      queueMicrotask(fire);
      return 0;
    },
    clearTimeout: () => {},
  });
  const delivered: EventDelivery[] = [];
  client.subscribe((delivery) => delivered.push(delivery as EventDelivery));
  client.start();
  for (let turn = 0; turn < 200; turn += 1) await Promise.resolve();
  await new Promise((resolve) => setImmediate(resolve));
  client.stop();
  return observe(delivered, client.cursor(AGGREGATE));
}

/** The same stream through both, compared. */
async function bothAgreeOn(
  values: readonly Record<string, unknown>[],
): Promise<Observed> {
  const fake = throughFake(values);
  const adapter = await throughAdapter(values);
  assert.deepEqual(adapter, fake, "the two clients answered differently");
  return fake;
}

test("a plain ordered stream reads the same through both", async () => {
  const seen = await bothAgreeOn([envelope(1), envelope(2), envelope(3)]);
  assert.deepEqual(seen.kinds, ["event", "event", "event"]);
  assert.equal(seen.cursor, 3);
});

test("a duplicate is dropped by both, before any listener sees it", async () => {
  const seen = await bothAgreeOn([envelope(1), envelope(1), envelope(2)]);
  assert.equal(seen.kinds.length, 2);
});

test("both stop the cursor at a gap rather than stepping over it", async () => {
  const seen = await bothAgreeOn([envelope(1), envelope(3)]);
  assert.equal(seen.cursor, 1, "3 arrived, but 2 is still missing");
  assert.equal(seen.kinds.length, 2, "and both were still delivered");
});

test("an unreadable value is a diagnostic in both, never a discard", async () => {
  const seen = await bothAgreeOn([
    { schemaVersion: 1, eventId: "evt_broken_0001" },
    envelope(1),
  ]);
  assert.deepEqual(seen.kinds, ["undecodable", "event"]);
});

test("an event type from a newer build keeps its envelope in both", async () => {
  const seen = await bothAgreeOn([
    envelope(1, "evt_future_0001", "quantum.entangled"),
  ]);
  assert.deepEqual(seen.kinds, ["unknown_type"]);
  assert.deepEqual(seen.identifiers, ["evt_future_0001"]);
});

test("the office runs offline unless every part of the target is configured", () => {
  // A half-configured office would open a stream scoped to nothing. Silence is
  // the honest answer, and the panel says so.
  assert.equal(liveStreamSettings({}), null);
  assert.equal(
    liveStreamSettings({
      NEXT_PUBLIC_OPENCEO_EVENTS_ENDPOINT: "https://control.example",
    }),
    null,
    "an endpoint alone is not a tenant boundary",
  );
  assert.deepEqual(
    liveStreamSettings({
      NEXT_PUBLIC_OPENCEO_EVENTS_ENDPOINT: "https://control.example",
      NEXT_PUBLIC_OPENCEO_COMPANY_ID: "company-demo-0001",
      NEXT_PUBLIC_OPENCEO_PROJECT_ID: "project-demo-0001",
      NEXT_PUBLIC_OPENCEO_AGGREGATE_ID: "run_demo_0001",
    }),
    {
      endpoint: "https://control.example",
      companyId: "company-demo-0001",
      projectId: "project-demo-0001",
      aggregateType: "run",
      aggregateId: "run_demo_0001",
    },
  );
});
