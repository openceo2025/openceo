import assert from "node:assert/strict";
import test from "node:test";
import {
  CAPABILITIES,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
  InMemoryCommandService,
  systemClock,
} from "@openceo/application";
import type {
  AuthorizationPolicy,
  Clock,
  IdentifierFactory,
} from "@openceo/application";
import { COMMAND_EXAMPLES } from "@openceo/contracts";
import type { Configuration } from "@openceo/config";
import { FakeIdentityProvider, FakeIdentityRefusedError } from "./identity.ts";
import { buildServer, MAXIMUM_BODY_BYTES } from "./server.ts";
import type { ServerDependencies } from "./server.ts";

const START = COMMAND_EXAMPLES.find(
  (entry) => entry.commandType === "work_item.start",
);
if (START === undefined) {
  throw new Error("the work_item.start example is required by these tests");
}
const startCommand = START.command;

function configuration(overrides: Partial<Configuration> = {}): Configuration {
  return {
    profile: "test",
    authentication: "fake",
    adapters: { agentRuntime: "fake", sandbox: "fake", workflow: "fake" },
    ...overrides,
  };
}

function stubClock(): Clock {
  let counter = 0;
  return {
    nowUtc(): string {
      const instant = new Date(
        Date.parse("2026-08-09T00:00:00.000Z") + counter * 1000,
      );
      counter += 1;
      return instant.toISOString();
    },
  };
}

function stubIdentifiers(): IdentifierFactory {
  let counter = 0;
  return {
    next(kind): string {
      counter += 1;
      return `${kind}_${String(counter).padStart(4, "0")}`;
    },
  };
}

function demoAuthorization(
  capabilities: readonly (typeof CAPABILITIES)[number][] = CAPABILITIES,
): AuthorizationPolicy {
  return createInMemoryAuthorizationPolicy([
    createMembershipRecord({
      companyId: "company_demo_01",
      actorId: "user_demo_0001",
      role: "owner",
      capabilities,
    }),
  ]);
}

function server(overrides: Partial<ServerDependencies> = {}) {
  let requestCounter = 0;
  const authorization = overrides.authorization ?? demoAuthorization();
  return buildServer({
    commands: new InMemoryCommandService({
      clock: stubClock(),
      identifiers: stubIdentifiers(),
      authorization,
    }),
    authorization,
    identity: new FakeIdentityProvider(configuration()),
    release: "test",
    isReady: () => true,
    requestId: () => {
      requestCounter += 1;
      return `req_${String(requestCounter).padStart(4, "0")}`;
    },
    ...overrides,
  });
}

const AUTHENTICATED = {
  "x-openceo-actor": "user_demo_0001",
  "x-openceo-company": "company_demo_01",
} as const;

test("liveness answers without touching any dependency", async () => {
  const app = server({
    // Readiness may be false and liveness must still answer, or an orchestrator
    // restarts a process that is merely waiting for something.
    isReady: () => false,
  });
  const response = await app.inject({ method: "GET", url: "/health/live" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { status: "live" });
  await app.close();
});

test("readiness reports 503 until the process may take work", async () => {
  let ready = false;
  const app = server({ isReady: () => ready });

  const first = await app.inject({ method: "GET", url: "/health/ready" });
  assert.equal(first.statusCode, 503);
  assert.equal(first.json().status, "not_ready");

  ready = true;
  const second = await app.inject({ method: "GET", url: "/health/ready" });
  assert.equal(second.statusCode, 200);
  assert.equal(second.json().status, "ready");
  await app.close();
});

test("every response carries a correlation identifier", async () => {
  const app = server();
  const generated = await app.inject({ method: "GET", url: "/health/live" });
  assert.equal(generated.headers["x-request-id"], "req_0001");

  // A caller-supplied identifier is echoed so a trace spans both sides.
  const supplied = await app.inject({
    method: "GET",
    url: "/health/live",
    headers: { "x-request-id": "req_from_client" },
  });
  assert.equal(supplied.headers["x-request-id"], "req_from_client");
  await app.close();
});

test("an accepted command returns 202 before any work is done", async () => {
  const started: string[] = [];
  const commands = new InMemoryCommandService({
    clock: stubClock(),
    identifiers: stubIdentifiers(),
    authorization: demoAuthorization(),
    onAccepted: (recorded) => started.push(recorded.aggregateId),
  });
  const app = server({ commands });

  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: AUTHENTICATED,
    payload: startCommand,
  });

  assert.equal(response.statusCode, 202);
  const body = response.json();
  assert.equal(body.result.outcome, "accepted");
  assert.equal(body.commandId, startCommand["commandId"]);
  assert.deepEqual(started, ["run_0001"]);
  await app.close();
});

test("a resent command returns the original identity", async () => {
  const app = server();
  const first = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: AUTHENTICATED,
    payload: startCommand,
  });
  const second = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: AUTHENTICATED,
    payload: { ...startCommand, commandId: "cmd_demo_9001" },
  });

  assert.equal(second.statusCode, 202);
  assert.equal(second.json().result.outcome, "duplicate");
  assert.equal(
    second.json().result.aggregateId,
    first.json().result.aggregateId,
  );
  await app.close();
});

test("an unauthenticated request is refused before the body is decoded", async () => {
  const app = server();
  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    // Deliberately malformed. An anonymous caller must not learn that the body
    // was also wrong, because that tells them which shapes this build accepts.
    payload: { schemaVersion: 99 },
  });

  assert.equal(response.statusCode, 403);
  assert.equal(response.json().result.error.code, "NOT_AUTHORIZED");
  await app.close();
});

test("an unauthorized command is refused with one opaque code", async () => {
  const authorization = demoAuthorization(["work_item.read"]);
  const app = server({
    authorization,
    commands: new InMemoryCommandService({
      clock: stubClock(),
      identifiers: stubIdentifiers(),
      authorization,
    }),
  });
  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: { ...AUTHENTICATED, "x-openceo-capabilities": "work_item.read" },
    payload: startCommand,
  });

  assert.equal(response.statusCode, 403);
  assert.equal(response.json().result.error.code, "NOT_AUTHORIZED");
  await app.close();
});

test("a command for another tenant is refused", async () => {
  const app = server();
  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: { ...AUTHENTICATED, "x-openceo-company": "company_other_1" },
    payload: { ...startCommand, companyId: "company_other_1" },
  });

  assert.equal(response.statusCode, 403);
  assert.equal(response.json().result.error.code, "NOT_AUTHORIZED");
  await app.close();
});

test("invalid input is refused with the contract error, not a parser message", async () => {
  const app = server();
  const cases: readonly (readonly [unknown, string, number])[] = [
    [{ schemaVersion: 2 }, "UNSUPPORTED_SCHEMA_VERSION", 400],
    [
      { ...startCommand, commandType: "work_item.teleport" },
      "UNKNOWN_COMMAND_TYPE",
      400,
    ],
    [{ ...startCommand, payload: {} }, "INVALID_PAYLOAD", 400],
    [{ ...startCommand, commandId: "short" }, "INVALID_COMMAND", 400],
    [{ ...startCommand, escalate: true }, "INVALID_COMMAND", 400],
  ];

  for (const [payload, code, status] of cases) {
    const response = await app.inject({
      method: "POST",
      url: "/v1/commands",
      headers: AUTHENTICATED,
      payload: payload as Record<string, unknown>,
    });
    assert.equal(response.statusCode, status, code);
    const error = response.json().result.error;
    assert.equal(error.code, code);
    // The refused value must not travel back to the caller.
    assert.equal(JSON.stringify(error).includes("teleport"), false);
    assert.deepEqual(Object.keys(error).sort(), [
      "code",
      "incidentId",
      "message",
      "paths",
      "retryable",
    ]);
  }
  await app.close();
});

test("a body larger than the limit is refused at the transport", async () => {
  const app = server();
  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: AUTHENTICATED,
    payload: {
      ...startCommand,
      payload: { workItemId: "w".repeat(MAXIMUM_BODY_BYTES) },
    },
  });

  assert.equal(response.statusCode, 413);
  assert.equal(response.json().result.error.code, "LIMIT_EXCEEDED");
  await app.close();
});

test("malformed JSON produces a stable code and never echoes the body", async () => {
  const app = server();
  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: { ...AUTHENTICATED, "content-type": "application/json" },
    payload: '{"schemaVersion": 1, "secret": "hunter-sentinel",',
  });

  assert.equal(response.statusCode, 400);
  const serialized = JSON.stringify(response.json());
  assert.equal(serialized.includes("hunter-sentinel"), false);
  assert.equal(response.json().result.error.code, "INVALID_COMMAND");
  await app.close();
});

test("an unknown route answers in the command error contract", async () => {
  const app = server();
  const response = await app.inject({ method: "GET", url: "/v1/secrets" });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().result.error.code, "NOT_FOUND");
  await app.close();
});

test("the fake identity provider refuses to exist in production", () => {
  assert.throws(
    () =>
      new FakeIdentityProvider(
        configuration({ profile: "production", authentication: "real" }),
      ),
    FakeIdentityRefusedError,
  );
  // The check is in the constructor, not in authenticate: a service that starts
  // and only fails on the first request has already reported itself healthy.
  assert.throws(
    () => new FakeIdentityProvider(configuration({ authentication: "real" })),
    /fake authentication mode/,
  );
});

test("the fake identity provider never accepts capability or company claims", () => {
  const identity = new FakeIdentityProvider(configuration());
  assert.equal(identity.authenticate({}), null);

  const full = identity.authenticate({ "x-openceo-actor": "user_demo_0001" });
  assert.deepEqual(full, {
    actorId: "user_demo_0001",
    actorKind: "human",
  });

  const limited = identity.authenticate({
    "x-openceo-actor": "user_demo_0001",
    "x-openceo-capabilities": "work_item.read, not_a_capability",
    "x-openceo-company": "company_other_1",
  });
  assert.deepEqual(limited, full);
});

test("the boundary depends on ports, not on an implementation", async () => {
  // The gateway is the only way a command leaves the boundary, so a stub that
  // records calls is enough to build a server. Nothing in the route reaches
  // past it.
  const submissions: unknown[] = [];
  const app = server({
    commands: {
      submit: async (submission) => {
        submissions.push(submission.command.commandType);
        return {
          schemaVersion: 1,
          commandId: submission.command.commandId,
          correlationId: submission.command.correlationId,
          respondedAt: systemClock().nowUtc(),
          result: {
            outcome: "accepted",
            aggregateType: "run",
            aggregateId: "run_stub_0001",
            sequence: null,
          },
        };
      },
    },
  });

  const response = await app.inject({
    method: "POST",
    url: "/v1/commands",
    headers: AUTHENTICATED,
    payload: startCommand,
  });
  assert.equal(response.statusCode, 202);
  assert.deepEqual(submissions, ["work_item.start"]);
  await app.close();
});
