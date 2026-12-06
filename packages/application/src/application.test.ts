import assert from "node:assert/strict";
import test from "node:test";
import { COMMAND_EXAMPLES, parseCommand } from "@openceo/contracts";
import type { Command, CommandType } from "@openceo/contracts";
import {
  authorizeCommand,
  CAPABILITIES,
  createInMemoryAuthorizationPolicy,
  createMembershipRecord,
} from "./authorization.ts";
import type {
  Capability,
  MembershipRecord,
  Principal,
} from "./authorization.ts";
import { commandFailure } from "./errors.ts";
import {
  commandFingerprint,
  InMemoryCommandService,
} from "./command-service.ts";
import type { Clock } from "./ports/clock.ts";
import type { IdentifierFactory, IdentifierKind } from "./ports/identifiers.ts";

function exampleCommand(commandType: CommandType): Command {
  const entry = COMMAND_EXAMPLES.find(
    (candidate) => candidate.commandType === commandType,
  );
  if (entry === undefined) {
    throw new Error(`the ${commandType} example is required by these tests`);
  }
  return parseCommand(entry.command);
}

const START = exampleCommand("work_item.start");

function principal(overrides: Partial<Principal> = {}): Principal {
  return {
    actorId: START.actor.id,
    actorKind: START.actor.kind,
    ...overrides,
  };
}

function membership(
  companyId = START.companyId,
  capabilities: readonly Capability[] = CAPABILITIES,
): MembershipRecord {
  return createMembershipRecord({
    companyId,
    actorId: START.actor.id,
    role: "owner",
    capabilities,
  });
}

function stubClock(start = "2026-08-09T00:00:00.000Z"): Clock {
  let counter = 0;
  return {
    nowUtc(): string {
      const instant = new Date(Date.parse(start) + counter * 1000);
      counter += 1;
      return instant.toISOString();
    },
  };
}

function stubIdentifiers(): IdentifierFactory {
  const counters = new Map<IdentifierKind, number>();
  return {
    next(kind: IdentifierKind): string {
      const value = (counters.get(kind) ?? 0) + 1;
      counters.set(kind, value);
      return `${kind}_${String(value).padStart(4, "0")}`;
    },
  };
}

function service(
  onAccepted?: ConstructorParameters<
    typeof InMemoryCommandService
  >[0]["onAccepted"],
  records: readonly MembershipRecord[] = [membership()],
): InMemoryCommandService {
  const authorization = createInMemoryAuthorizationPolicy(records);
  return new InMemoryCommandService({
    clock: stubClock(),
    identifiers: stubIdentifiers(),
    authorization,
    ...(onAccepted === undefined ? {} : { onAccepted }),
  });
}

function retry(command: Command, commandId: string): Command {
  // What a client actually resends: a new command id and a re-read clock, with
  // the idempotency key held constant.
  return {
    ...command,
    commandId,
    requestedAt: "2026-08-09T00:05:00.000Z",
  } as Command;
}

test("every command type has a declared capability", () => {
  for (const entry of COMMAND_EXAMPLES) {
    const command = parseCommand(entry.command);
    const decision = authorizeCommand(principal(), command, membership());
    assert.equal(decision.allowed, true, entry.commandType);
  }
});

test("a command naming another tenant is refused", () => {
  const decision = authorizeCommand(
    principal(),
    START,
    membership("company_other_1"),
  );
  assert.deepEqual(decision, { allowed: false, reason: "tenant_mismatch" });
});

test("a command claiming another actor is refused", () => {
  assert.deepEqual(
    authorizeCommand(
      principal({ actorId: "user_other_01" }),
      START,
      membership(),
    ),
    {
      allowed: false,
      reason: "actor_mismatch",
    },
  );
  assert.deepEqual(
    authorizeCommand(principal({ actorKind: "agent" }), START, membership()),
    {
      allowed: false,
      reason: "actor_mismatch",
    },
  );
});

test("a principal without the required capability is refused", () => {
  const readOnly: readonly Capability[] = ["work_item.read"];
  const decision = authorizeCommand(
    principal(),
    START,
    membership(START.companyId, readOnly),
  );
  assert.deepEqual(decision, { allowed: false, reason: "missing_capability" });
});

test("a project-scoped grant cannot be used for another project", () => {
  const grant = createMembershipRecord({
    companyId: START.companyId,
    actorId: START.actor.id,
    grants: [
      {
        capability: "work_item.execute",
        scope: {
          kind: "project",
          companyId: START.companyId,
          projectId: START.projectId,
        },
      },
    ],
  });
  assert.equal(authorizeCommand(principal(), START, grant).allowed, true);
  assert.equal(
    authorizeCommand(
      principal(),
      { ...START, projectId: "project_other_1" } as Command,
      grant,
    ).allowed,
    false,
  );
});

test("commands and event subscriptions use the same scoped policy", async () => {
  const authorization = createInMemoryAuthorizationPolicy([membership()]);
  const allowedCommand = await authorization.authorizeCommand(
    principal(),
    START,
  );
  const allowedSubscription = await authorization.authorizeEventSubscription({
    principal: principal(),
    companyId: START.companyId,
    projectId: START.projectId,
    aggregateType: "run",
    aggregateId: "run_demo_0001",
  });
  assert.deepEqual(allowedCommand, { allowed: true });
  assert.deepEqual(allowedSubscription, { allowed: true });

  const deniedSubscription = await authorization.authorizeEventSubscription({
    principal: principal(),
    companyId: "company_other_1",
    projectId: START.projectId,
    aggregateType: "run",
    aggregateId: "run_demo_0001",
  });
  assert.deepEqual(deniedSubscription, {
    allowed: false,
    reason: "membership_missing",
  });
});

test("starting a run needs execute, not write", () => {
  const writer: readonly Capability[] = ["work_item.read", "work_item.write"];
  assert.equal(
    authorizeCommand(principal(), START, membership(START.companyId, writer))
      .allowed,
    false,
  );
  assert.equal(
    authorizeCommand(
      principal(),
      exampleCommand("work_item.mark_ready"),
      membership(START.companyId, writer),
    ).allowed,
    true,
  );
});

test("an accepted command records intent and returns identity", async () => {
  const started: string[] = [];
  const commands = service((recorded) => started.push(recorded.aggregateId));

  const result = await commands.submit({
    command: START,
    principal: principal(),
  });

  assert.equal(result.commandId, START.commandId);
  assert.equal(result.correlationId, START.correlationId);
  // `assert.equal` from node:assert/strict is an assertion signature, so the
  // union is narrowed to its accepted arm from here on without a second guard.
  assert.equal(result.result.outcome, "accepted");
  assert.equal(result.result.aggregateType, "run");
  assert.equal(result.result.aggregateId, "run_0001");
  // No event has been published by this layer, so there is no position to
  // resume from and the contract says so rather than inventing one.
  assert.equal(result.result.sequence, null);
  assert.deepEqual(started, ["run_0001"]);
});

test("a resent command returns the original identity and creates nothing", async () => {
  const started: string[] = [];
  const commands = service((recorded) => started.push(recorded.aggregateId));

  const first = await commands.submit({
    command: START,
    principal: principal(),
  });
  const second = await commands.submit({
    command: retry(START, "cmd_demo_9001"),
    principal: principal(),
  });

  assert.equal(first.result.outcome, "accepted");
  assert.equal(second.result.outcome, "duplicate");
  assert.equal(second.result.aggregateId, first.result.aggregateId);
  assert.deepEqual(
    started,
    ["run_0001"],
    "a retry must not start a second run",
  );
  assert.equal(commands.recordedCommands().length, 1);
  // The result answers the request that was made, not the one it duplicates.
  assert.equal(second.commandId, "cmd_demo_9001");
});

test("the same key with a different intent is refused, not guessed", async () => {
  const commands = service();
  await commands.submit({ command: START, principal: principal() });

  const different = {
    ...START,
    commandId: "cmd_demo_9002",
    payload: { workItemId: "work_demo_0009" },
  } as Command;
  const result = await commands.submit({
    command: different,
    principal: principal(),
  });

  assert.equal(result.result.outcome, "rejected");
  assert.equal(result.result.error.code, "IDEMPOTENCY_KEY_CONFLICT");
  assert.deepEqual(result.result.error.paths, ["/idempotencyKey"]);
  assert.equal(result.result.error.retryable, false);
});

test("two tenants may use the same idempotency key", async () => {
  const commands = service(undefined, [
    membership(),
    membership("company_other_1"),
  ]);
  const other = { ...START, companyId: "company_other_1" } as Command;

  const first = await commands.submit({
    command: START,
    principal: principal(),
  });
  const second = await commands.submit({
    command: other,
    principal: principal(),
  });

  assert.equal(first.result.outcome, "accepted");
  assert.equal(second.result.outcome, "accepted");
  assert.notEqual(second.result.aggregateId, first.result.aggregateId);
});

test("an unauthorized command is rejected without recording anything", async () => {
  const started: string[] = [];
  const commands = service(
    (recorded) => started.push(recorded.aggregateId),
    [membership(START.companyId, ["work_item.read"])],
  );

  const result = await commands.submit({
    command: START,
    principal: principal(),
  });

  assert.equal(result.result.outcome, "rejected");
  assert.equal(result.result.error.code, "NOT_AUTHORIZED");
  assert.deepEqual(started, []);
  assert.equal(commands.recordedCommands().length, 0);
});

test("an authorization refusal never says which check failed", () => {
  // Telling a caller apart "wrong company" from "no permission" lets them
  // enumerate companies. All three failures produce one public error.
  const messages = new Set<string>();
  for (const reason of [
    "tenant_mismatch",
    "actor_mismatch",
    "missing_capability",
  ] as const) {
    const failure = commandFailure("NOT_AUTHORIZED");
    messages.add(JSON.stringify(failure));
    assert.equal(failure.code, "NOT_AUTHORIZED");
    assert.equal(failure.message.includes(reason), false);
  }
  assert.equal(messages.size, 1);
});

test("a fingerprint ignores the fields a retry legitimately changes", () => {
  assert.equal(
    commandFingerprint(START),
    commandFingerprint(retry(START, "cmd_demo_9003")),
  );
  assert.notEqual(
    commandFingerprint(START),
    commandFingerprint({
      ...START,
      payload: { workItemId: "work_demo_0009" },
    } as Command),
  );
});

test("a fingerprint does not depend on key order", () => {
  const reordered = Object.fromEntries(
    Object.entries(START).reverse(),
  ) as unknown as Command;
  assert.equal(commandFingerprint(START), commandFingerprint(reordered));
});

test("a public failure carries no internal detail", () => {
  const failure = commandFailure("INTERNAL_ERROR", {
    incidentId: "incident_0001",
  });
  assert.deepEqual(Object.keys(failure).sort(), [
    "code",
    "incidentId",
    "message",
    "paths",
    "retryable",
  ]);
  assert.equal(failure.retryable, true);
  assert.equal(commandFailure("NOT_AUTHORIZED").retryable, false);
});
