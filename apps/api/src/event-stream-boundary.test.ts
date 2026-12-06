import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPABILITIES,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
  InMemoryCommandService,
  ProjectEventStream,
  systemClock,
} from "@openceo/application";
import type {
  EventStreamIdentity,
  EventStreamStore,
} from "@openceo/application";
import { RUNTIME_EVENT_EXAMPLES, parseRuntimeEvent } from "@openceo/contracts";
import type { RuntimeEventEnvelope } from "@openceo/contracts";
import type { Configuration } from "@openceo/config";
import { FakeIdentityProvider } from "./identity.ts";
import { buildServer } from "./server.ts";

const COMPANY = "company_stream_api_01";
const ACTOR = "user_stream_api_01";
const CONSUMER = "api-browser-01";

const example = RUNTIME_EVENT_EXAMPLES[0];
if (example === undefined) {
  throw new Error("the runtime event example is required by these tests");
}
const parsed = parseRuntimeEvent(example.event);
const EVENT: RuntimeEventEnvelope = Object.freeze({
  ...parsed,
  eventId: "evt_stream_api_0001",
  sequence: 1,
});

class MemoryEventStore implements EventStreamStore {
  #cursor = 0;

  async getCursor(): Promise<number> {
    return this.#cursor;
  }

  async deliver(_consumerId: string, incoming: RuntimeEventEnvelope) {
    if (incoming.sequence <= this.#cursor) {
      return { kind: "duplicate" as const, cursor: this.#cursor };
    }
    if (incoming.sequence > this.#cursor + 1) {
      return {
        kind: "gap" as const,
        cursor: this.#cursor,
        expectedSequence: this.#cursor + 1,
      };
    }
    this.#cursor = incoming.sequence;
    return { kind: "accepted" as const, cursor: this.#cursor };
  }

  async replay(
    _consumerId: string,
    stream: EventStreamIdentity,
  ): Promise<RuntimeEventEnvelope[]> {
    return this.#cursor < EVENT.sequence &&
      stream.aggregateType === EVENT.aggregateType &&
      stream.aggregateId === EVENT.aggregateId
      ? [EVENT]
      : [];
  }
}

function configuration(): Configuration {
  return {
    profile: "test",
    authentication: "fake",
    adapters: { agentRuntime: "fake", sandbox: "fake", workflow: "fake" },
  };
}

function dependencies(eventStream?: ProjectEventStream) {
  const authorization = createInMemoryAuthorizationPolicy([
    createMembershipRecord({
      companyId: COMPANY,
      actorId: ACTOR,
      role: "owner",
      capabilities: CAPABILITIES,
    }),
  ]);
  const base = {
    commands: new InMemoryCommandService({
      clock: systemClock(),
      identifiers: {
        next(kind: string): string {
          return `${kind}_api_test`;
        },
      },
      authorization,
    }),
    authorization,
    identity: new FakeIdentityProvider(configuration()),
    release: "test",
    isReady: () => true,
    requestId: () => "req_stream_api_01",
  };
  return eventStream === undefined ? base : { ...base, eventStream };
}

const headers = {
  "x-openceo-actor": ACTOR,
  "x-openceo-company": COMPANY,
} as const;

function url(): string {
  const params = new URLSearchParams({
    companyId: COMPANY,
    projectId: "project_stream_api_01",
    aggregateType: EVENT.aggregateType,
    aggregateId: EVENT.aggregateId,
    consumerId: CONSUMER,
  });
  return `/v1/events?${params.toString()}`;
}

test("the event route refuses anonymous and unconfigured subscriptions", async () => {
  const unconfigured = buildServer(dependencies());
  const missing = await unconfigured.inject({
    method: "GET",
    url: url(),
    headers,
  });
  assert.equal(missing.statusCode, 503);
  assert.equal(missing.json().result.error.code, "INTERNAL_ERROR");
  await unconfigured.close();

  const anonymous = buildServer(dependencies());
  const refused = await anonymous.inject({ method: "GET", url: url() });
  assert.equal(refused.statusCode, 403);
  assert.equal(refused.json().result.error.code, "NOT_AUTHORIZED");
  await anonymous.close();
});

test("the event route writes replayed NDJSON frames and closes cleanly", async () => {
  const store = new MemoryEventStore();
  const authorization = dependencies().authorization;
  const eventStream = new ProjectEventStream({ authorization, store });
  const app = buildServer(dependencies(eventStream));

  const responsePromise = app.inject({
    method: "GET",
    url: url(),
    headers,
  });
  await new Promise((resolve) => setTimeout(resolve, 10));
  eventStream.close();
  const response = await responsePromise;

  assert.equal(response.statusCode, 200);
  const frames = response.body
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { kind: string });
  assert.equal(frames[0]?.kind, "event");
  assert.equal(frames.at(-1)?.kind, "closed");
  await app.close();
});
