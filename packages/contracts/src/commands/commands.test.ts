import assert from "node:assert/strict";
import test from "node:test";
import { Value } from "@sinclair/typebox/value";
import { isContractError } from "../errors.ts";
import { COMMAND_ACTOR_KINDS } from "./envelope.ts";
import {
  decodeCommand,
  isCommandOf,
  parseCommand,
  parseCommandResult,
} from "./decode.ts";
import {
  COMMAND_ERROR_CODES,
  CommandErrorSchema,
  toPublicCommandError,
} from "./errors.ts";
import type { InternalCommandDiagnostic } from "./errors.ts";
import {
  COMMAND_EXAMPLES,
  COMMAND_RESULT_EXAMPLES,
  missingExampleCommandTypes,
} from "./examples.ts";
import type { CommandExample } from "./examples.ts";
import { COMMAND_TYPES } from "./payloads.ts";
import type { CommandType } from "./payloads.ts";
import { CommandResultEnvelopeSchema } from "./results.ts";

function exampleOf(commandType: CommandType): CommandExample {
  const entry = COMMAND_EXAMPLES.find(
    (candidate) => candidate.commandType === commandType,
  );
  if (entry === undefined) {
    throw new Error(`the ${commandType} example is required by these tests`);
  }
  return entry;
}

const START = exampleOf("work_item.start");

function start(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return { ...START.command, ...overrides };
}

function resultExample(name: string): Record<string, unknown> {
  const entry = COMMAND_RESULT_EXAMPLES.find(
    (candidate) => candidate.name === name,
  );
  if (entry === undefined) {
    throw new Error(`the ${name} result example is required by these tests`);
  }
  return { ...entry.result };
}

test("every command type has an example and every example decodes", () => {
  assert.deepEqual([...missingExampleCommandTypes()], []);
  assert.equal(COMMAND_EXAMPLES.length, COMMAND_TYPES.length);
  for (const entry of COMMAND_EXAMPLES) {
    const decoded = decodeCommand(entry.command);
    assert.equal(
      decoded.kind,
      "command",
      `${entry.commandType}: ${JSON.stringify(decoded)}`,
    );
  }
});

test("a command survives a JSON round trip unchanged", () => {
  for (const entry of COMMAND_EXAMPLES) {
    const roundTripped: unknown = JSON.parse(JSON.stringify(entry.command));
    assert.deepEqual(roundTripped, entry.command);
    assert.equal(decodeCommand(roundTripped).kind, "command");
  }
});

test("every command carries actor, tenant, correlation, and retry identity", () => {
  // The acceptance rule for this contract, checked against every example
  // rather than against the schema alone, so an example cannot drift from it.
  for (const entry of COMMAND_EXAMPLES) {
    for (const field of [
      "schemaVersion",
      "commandId",
      "commandType",
      "companyId",
      "projectId",
      "requestedAt",
      "correlationId",
      "idempotencyKey",
      "actor",
      "payload",
    ]) {
      assert.ok(
        field in entry.command,
        `${entry.commandType} is missing ${field}`,
      );
    }
    const actor = entry.command["actor"] as { kind: string };
    assert.ok(COMMAND_ACTOR_KINDS.includes(actor.kind as never));
    assert.ok((entry.command["idempotencyKey"] as string).length >= 16);
  }
});

test("the payload type follows from the command type without a cast", () => {
  const decoded = decodeCommand(START.command);
  assert.equal(decoded.kind, "command");
  if (decoded.kind !== "command") {
    return;
  }
  assert.equal(isCommandOf(decoded.command, "work_item.start"), true);
  assert.equal(isCommandOf(decoded.command, "work_item.cancel"), false);
  if (isCommandOf(decoded.command, "work_item.start")) {
    assert.equal(decoded.command.payload.workItemId, "work_demo_0001");
  }
});

test("a non-object is refused before any field is inspected", () => {
  for (const value of [null, undefined, 1, "command", [], true]) {
    const decoded = decodeCommand(value);
    assert.equal(decoded.kind, "invalid");
    if (decoded.kind === "invalid") {
      assert.equal(decoded.error.code, "INVALID_COMMAND");
    }
  }
});

test("an unsupported version fails as a version problem, not a field problem", () => {
  for (const version of [2, 0, "1", null, undefined]) {
    const decoded = decodeCommand(start({ schemaVersion: version }));
    assert.equal(decoded.kind, "invalid");
    if (decoded.kind === "invalid") {
      assert.equal(decoded.error.code, "UNSUPPORTED_SCHEMA_VERSION");
      assert.deepEqual(decoded.error.paths, ["/schemaVersion"]);
    }
  }
});

test("an unknown property is refused rather than carried through", () => {
  const decoded = decodeCommand(start({ escalate: true }));
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.error.code, "INVALID_COMMAND");
  }
});

test("envelope field rules are enforced", () => {
  const cases: readonly (readonly [string, unknown])[] = [
    ["commandId", "short"],
    ["commandType", "notnamespaced"],
    ["companyId", "has space"],
    ["projectId", ""],
    ["requestedAt", "2026-08-09T09:00:00+09:00"],
    ["requestedAt", "2026-08-09T00:00:00Z"],
    ["correlationId", "/traversal"],
    // Fifteen characters: one below the published minimum.
    ["idempotencyKey", "demo-key-000000"],
    ["idempotencyKey", "x".repeat(201)],
    ["actor", { kind: "browser", id: "user_demo_0001" }],
    ["actor", { kind: "human", id: "short" }],
    ["actor", { kind: "human", id: "user_demo_0001", role: "owner" }],
    ["payload", "not-an-object"],
  ];
  for (const [field, value] of cases) {
    const decoded = decodeCommand(start({ [field]: value }));
    assert.equal(decoded.kind, "invalid", `${field} should have been refused`);
    if (decoded.kind === "invalid") {
      assert.equal(decoded.error.code, "INVALID_COMMAND");
      assert.ok(
        decoded.error.paths.some((path) => path.startsWith(`/${field}`)),
        `${field}: reported ${decoded.error.paths.join(",")}`,
      );
    }
  }
});

test("a missing required field is refused", () => {
  const withoutActor: Record<string, unknown> = start();
  delete withoutActor["actor"];
  const decoded = decodeCommand(withoutActor);
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.error.code, "INVALID_COMMAND");
  }
});

test("an unknown command type is refused, never forwarded", () => {
  // Unlike an unknown event, an unknown command has no safe neutral handling.
  // Nothing downstream can decide what a request it does not understand meant.
  const decoded = decodeCommand(
    start({ commandType: "work_item.teleport", payload: {} }),
  );
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind === "invalid") {
    assert.equal(decoded.error.code, "UNKNOWN_COMMAND_TYPE");
    assert.deepEqual(decoded.error.paths, ["/commandType"]);
  }
});

test("a known command type with a wrong payload is a payload failure", () => {
  const cases: readonly Record<string, unknown>[] = [
    {},
    { workItemId: "short" },
    { workItemId: "work_demo_0001", extra: 1 },
  ];
  for (const payload of cases) {
    const decoded = decodeCommand(start({ payload }));
    assert.equal(decoded.kind, "invalid");
    if (decoded.kind === "invalid") {
      assert.equal(decoded.error.code, "INVALID_PAYLOAD");
      assert.ok(
        decoded.error.paths.every((path) => path.startsWith("/payload")),
        decoded.error.paths.join(","),
      );
    }
  }
});

test("a refusal is a valid public error and never carries the rejected value", () => {
  // Contains a space and a slash, so it is not a valid opaque identifier.
  const sentinel = "rejected value / must not be echoed";
  const decoded = decodeCommand(start({ commandId: sentinel }));
  assert.equal(decoded.kind, "invalid");
  if (decoded.kind !== "invalid") {
    return;
  }
  assert.equal(Value.Check(CommandErrorSchema, decoded.error), true);
  assert.equal(JSON.stringify(decoded.error).includes(sentinel), false);
  assert.deepEqual(
    Object.keys(decoded.error).sort(),
    ["code", "incidentId", "message", "paths", "retryable"],
    "a refusal must expose exactly the published fields",
  );
});

test("decoding never throws, whatever it is given", () => {
  const hostile: readonly unknown[] = [
    Object.create(null),
    { schemaVersion: 1, payload: { toString: null } },
    {
      schemaVersion: 1,
      get commandId() {
        return "cmd_demo_0001";
      },
    },
    new Map(),
  ];
  for (const value of hostile) {
    assert.doesNotThrow(() => decodeCommand(value));
  }
});

test("parsing throws for a caller that cannot continue", () => {
  assert.deepEqual(parseCommand(START.command), START.command);
  assert.throws(
    () => parseCommand(start({ commandId: "short" })),
    (error: unknown) =>
      isContractError(error) && error.code === "INVALID_COMMAND",
  );
  assert.throws(
    () => parseCommand(start({ schemaVersion: 99 })),
    (error: unknown) =>
      isContractError(error) && error.code === "UNSUPPORTED_SCHEMA_VERSION",
  );
});

test("an internal diagnostic is projected onto the public fields only", () => {
  const diagnostic: InternalCommandDiagnostic = {
    code: "INTERNAL_ERROR",
    message: "The run store rejected the write.",
    retryable: true,
    paths: ["/payload/workItemId"],
    incidentId: "incident_demo_01",
    // Stands in for what really lands here: a stack, a provider message, a
    // connection string. The sentinels are inert, because the repository
    // secret scan reads literals and cannot know a leak was staged on purpose.
    internalDetail: {
      stack: "operator-only-stack-frame",
      providerMessage: "operator-only-provider-detail",
    },
  };
  const publicError = toPublicCommandError(diagnostic);

  assert.equal(Value.Check(CommandErrorSchema, publicError), true);
  const serialized = JSON.stringify(publicError);
  assert.equal(serialized.includes("operator-only"), false);
  assert.deepEqual(Object.keys(publicError).sort(), [
    "code",
    "incidentId",
    "message",
    "paths",
    "retryable",
  ]);
  assert.equal(publicError.incidentId, "incident_demo_01");
});

test("a public error stays inside the published bounds", () => {
  const publicError = toPublicCommandError({
    code: "INVALID_COMMAND",
    message: "x".repeat(500),
    retryable: false,
    paths: Array.from({ length: 20 }, (_, index) => `/field${index}`),
    incidentId: null,
  });
  assert.equal(publicError.message.length, 200);
  assert.equal(publicError.paths.length, 8);
  assert.equal(Value.Check(CommandErrorSchema, publicError), true);
});

test("a public error always has a message a person can read", () => {
  const publicError = toPublicCommandError({
    code: "NOT_AUTHORIZED",
    message: "   ",
    retryable: false,
    paths: [],
    incidentId: null,
  });
  assert.equal(publicError.message, "NOT_AUTHORIZED");
  assert.equal(Value.Check(CommandErrorSchema, publicError), true);
});

test("every declared error code is usable and the list has no duplicates", () => {
  assert.equal(new Set(COMMAND_ERROR_CODES).size, COMMAND_ERROR_CODES.length);
  for (const code of COMMAND_ERROR_CODES) {
    const publicError = toPublicCommandError({
      code,
      message: code,
      retryable: false,
      paths: [],
      incidentId: null,
    });
    assert.equal(Value.Check(CommandErrorSchema, publicError), true, code);
  }
});

test("both arms of the result union parse", () => {
  for (const entry of COMMAND_RESULT_EXAMPLES) {
    const parsed = parseCommandResult(entry.result);
    assert.deepEqual(parsed, entry.result);
  }
});

test("a duplicate result reports the identity of the original command", () => {
  // A retry must be able to follow the run the first attempt created, which is
  // why `duplicate` carries the same identity fields as `accepted` (INV-006).
  const accepted = resultExample("accepted");
  const duplicate = resultExample("duplicate");
  const acceptedResult = accepted["result"] as Record<string, unknown>;
  const duplicateResult = duplicate["result"] as Record<string, unknown>;

  assert.equal(duplicateResult["outcome"], "duplicate");
  assert.equal(duplicateResult["aggregateId"], acceptedResult["aggregateId"]);
  assert.deepEqual(
    Object.keys(duplicateResult).sort(),
    Object.keys(acceptedResult).sort(),
  );
});

test("an impossible result combination is unrepresentable", () => {
  const accepted = resultExample("accepted");
  const rejected = resultExample("rejected");
  const invalid: readonly unknown[] = [
    // Accepted with an error attached.
    {
      ...accepted,
      result: {
        ...(accepted["result"] as object),
        error: (rejected["result"] as Record<string, unknown>)["error"],
      },
    },
    // Rejected while claiming an aggregate identity.
    {
      ...rejected,
      result: { ...(rejected["result"] as object), aggregateId: "run_demo_01" },
    },
    // An outcome nobody publishes.
    {
      ...accepted,
      result: { ...(accepted["result"] as object), outcome: "ok" },
    },
  ];
  for (const value of invalid) {
    assert.equal(Value.Check(CommandResultEnvelopeSchema, value), false);
    assert.throws(
      () => parseCommandResult(value),
      (error: unknown) =>
        isContractError(error) && error.code === "INVALID_COMMAND_RESULT",
    );
  }
});

test("a result of an unsupported version fails as a version problem", () => {
  const accepted = resultExample("accepted");
  assert.throws(
    () => parseCommandResult({ ...accepted, schemaVersion: 2 }),
    (error: unknown) =>
      isContractError(error) && error.code === "UNSUPPORTED_SCHEMA_VERSION",
  );
  assert.throws(
    () => parseCommandResult(null),
    (error: unknown) =>
      isContractError(error) && error.code === "INVALID_COMMAND_RESULT",
  );
});
