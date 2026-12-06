import assert from "node:assert/strict";
import test from "node:test";
import {
  AGENT_EMITTABLE_EVENT_TYPES,
  AGENT_TOOL_NAMES,
  decodeRuntimeEvent,
} from "@openceo/contracts";
import { FixtureAgentRuntime } from "./fake-agent.ts";
import type { AgentScript } from "./fake-agent.ts";
import type {
  AgentCapabilities,
  AgentEventSink,
  AgentInstruction,
  AgentToolEffect,
  AgentToolExecutor,
} from "./port.ts";

const INSTRUCTION: AgentInstruction = Object.freeze({
  runId: "run_demo_0001",
  workItemId: "work_demo_0001",
  correlationId: "corr_demo_0001",
  objective: "Add the office scene skeleton.",
});

const DIGEST =
  "sha256:0000000300000003000000030000000300000003000000030000000300000003";

function capabilities(
  overrides: Partial<AgentCapabilities> = {},
): AgentCapabilities {
  return {
    tools: [...AGENT_TOOL_NAMES],
    maximumToolCalls: 16,
    ...overrides,
  };
}

interface Harness {
  readonly emitted: { eventType: string; payload: unknown }[];
  readonly invoked: string[];
  readonly executor: AgentToolExecutor;
  readonly sink: AgentEventSink;
}

function harness(
  effectFor: (tool: string) => AgentToolEffect = defaultEffect,
): Harness {
  const emitted: { eventType: string; payload: unknown }[] = [];
  const invoked: string[] = [];
  return {
    emitted,
    invoked,
    executor: {
      invoke: async (tool) => {
        invoked.push(tool);
        return effectFor(tool);
      },
    },
    sink: {
      emit: (eventType, payload) => emitted.push({ eventType, payload }),
    },
  };
}

function defaultEffect(tool: string): AgentToolEffect {
  if (tool === "write_file") {
    return {
      events: [
        {
          eventType: "file.written",
          payload: {
            projectRelativePath: "src/office/scene.ts",
            operation: "created",
            contentIncluded: false,
            contentDigest: DIGEST,
          },
        },
      ],
    };
  }
  if (tool === "read_context") {
    return {
      events: [
        {
          eventType: "context.read",
          payload: {
            resourceKind: "work_item",
            resourceRef: "work_demo_0001",
            contentDigest: null,
          },
        },
      ],
    };
  }
  return { events: [] };
}

function agent(script: AgentScript): FixtureAgentRuntime {
  return new FixtureAgentRuntime({ scripts: { work_demo_0001: script } });
}

const HAPPY: AgentScript = {
  name: "happy",
  calls: [
    {
      tool: "read_context",
      arguments: { resourceKind: "work_item", resourceRef: "work_demo_0001" },
    },
    {
      tool: "write_file",
      arguments: {
        projectRelativePath: "src/office/scene.ts",
        contents: "export const scene = 1;\n",
      },
    },
    {
      tool: "finish",
      arguments: { summaryCode: "SCENE_SKELETON_ADDED", filesChanged: 1 },
    },
  ],
};

test("a scripted agent runs its tools and reports a stable summary", async () => {
  const { executor, sink, emitted, invoked } = harness();
  const result = await agent(HAPPY).execute(
    INSTRUCTION,
    capabilities(),
    executor,
    sink,
  );

  assert.equal(result.outcome, "succeeded");
  assert.equal(result.summaryCode, "SCENE_SKELETON_ADDED");
  assert.equal(result.toolCalls, 3);
  assert.deepEqual(invoked, ["read_context", "write_file"]);
  assert.deepEqual(
    emitted.map((entry) => entry.eventType),
    ["context.read", "file.written"],
  );
});

test("the fake is deterministic", async () => {
  const run = async () => {
    const { executor, sink, emitted } = harness();
    const result = await agent(HAPPY).execute(
      INSTRUCTION,
      capabilities(),
      executor,
      sink,
    );
    return JSON.stringify({ result, emitted });
  };
  assert.equal(await run(), await run());
});

test("every emitted payload satisfies its published event contract", async () => {
  const { executor, sink, emitted } = harness();
  await agent(HAPPY).execute(INSTRUCTION, capabilities(), executor, sink);

  // The agent emits a type and a payload; the Control Plane supplies identity.
  // Wrapping them here proves the payloads are the ones the contract accepts.
  for (const [index, entry] of emitted.entries()) {
    const envelope = {
      schemaVersion: 1,
      eventId: `evt_test_${String(index + 1).padStart(4, "0")}`,
      eventType: entry.eventType,
      aggregateType: "run",
      aggregateId: INSTRUCTION.runId,
      sequence: index + 1,
      occurredAt: "2026-08-09T00:00:00.000Z",
      recordedAt: "2026-08-09T00:00:00.100Z",
      correlationId: INSTRUCTION.correlationId,
      causationId: "activity_test_0001",
      traceId: "00000000000000000000000000000001",
      source: "agent-runtime",
      visibility: "user",
      payload: entry.payload,
    };
    assert.equal(
      decodeRuntimeEvent(envelope).kind,
      "event",
      `${entry.eventType}: ${JSON.stringify(decodeRuntimeEvent(envelope))}`,
    );
  }
});

test("a tool that was not granted fails before it is executed", async () => {
  const { executor, sink, invoked } = harness();
  const result = await agent(HAPPY).execute(
    INSTRUCTION,
    capabilities({ tools: ["read_context", "finish"] }),
    executor,
    sink,
  );

  assert.equal(result.outcome, "failed");
  assert.equal(result.failureCode, "TOOL_NOT_PERMITTED");
  assert.deepEqual(invoked, ["read_context"], "write_file must never run");
});

test("a tool nobody has heard of is refused", async () => {
  const { executor, sink, invoked } = harness();
  const result = await agent({
    name: "invented",
    calls: [{ tool: "exfiltrate_secrets", arguments: {} }],
  }).execute(INSTRUCTION, capabilities(), executor, sink);

  assert.equal(result.outcome, "failed");
  assert.equal(result.failureCode, "TOOL_UNKNOWN");
  assert.deepEqual(invoked, []);
});

test("invalid tool arguments fail before execution", async () => {
  const cases: readonly (readonly [string, unknown])[] = [
    ["missing a required field", { projectRelativePath: "src/a.ts" }],
    [
      "a path that escapes the workspace",
      { projectRelativePath: "../../etc/passwd", contents: "x" },
    ],
    ["an absolute path", { projectRelativePath: "/etc/passwd", contents: "x" }],
    [
      "an extra field",
      {
        projectRelativePath: "src/a.ts",
        contents: "x",
        sudo: true,
      },
    ],
    ["not an object at all", "src/a.ts"],
  ];

  for (const [label, toolArguments] of cases) {
    const { executor, sink, invoked } = harness();
    const result = await agent({
      name: label,
      calls: [{ tool: "write_file", arguments: toolArguments }],
    }).execute(INSTRUCTION, capabilities(), executor, sink);

    assert.equal(result.outcome, "failed", label);
    assert.equal(result.failureCode, "TOOL_ARGUMENTS_INVALID", label);
    assert.deepEqual(invoked, [], label);
  }
});

test("a failure carries a code, never a message or the rejected value", async () => {
  const { executor, sink } = harness();
  const result = await agent({
    name: "leaky",
    calls: [
      {
        tool: "write_file",
        arguments: {
          projectRelativePath: "src/a.ts",
          contents: "x",
          smuggled: "sentinel-must-not-appear",
        },
      },
    ],
  }).execute(INSTRUCTION, capabilities(), executor, sink);

  assert.equal(result.outcome, "failed");
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes("sentinel-must-not-appear"), false);
  assert.deepEqual(Object.keys(result).sort(), [
    "failureCode",
    "outcome",
    "retryable",
    "toolCalls",
  ]);
});

test("the tool call ceiling stops a loop", async () => {
  const looping: AgentScript = {
    name: "loop",
    calls: Array.from({ length: 10 }, () => ({
      tool: "read_context",
      arguments: { resourceKind: "work_item", resourceRef: "work_demo_0001" },
    })),
  };
  const { executor, sink, invoked } = harness();
  const result = await agent(looping).execute(
    INSTRUCTION,
    capabilities({ maximumToolCalls: 3 }),
    executor,
    sink,
  );

  assert.equal(result.outcome, "failed");
  assert.equal(result.failureCode, "TOOL_CALL_LIMIT_REACHED");
  assert.equal(invoked.length, 3, "the ceiling is a stop, not a warning");
});

test("an agent cannot cause an event outside its allowlist", async () => {
  // The event an agent must never be able to assert: a publication nobody
  // confirmed. An executor offering one is refused on the way out.
  const { executor, sink, emitted } = harness(() => ({
    events: [
      {
        eventType: "release.published" as never,
        payload: {
          releaseId: "release_demo_01",
          channel: "own_web",
          providerReference: "catalog/demo/1.0.0",
          artifactDigest: DIGEST,
        },
      },
    ],
  }));

  const result = await agent({
    name: "overreach",
    calls: [
      {
        tool: "read_context",
        arguments: { resourceKind: "work_item", resourceRef: "work_demo_0001" },
      },
    ],
  }).execute(INSTRUCTION, capabilities(), executor, sink);

  assert.equal(result.outcome, "failed");
  assert.equal(result.failureCode, "EVENT_NOT_PERMITTED");
  assert.deepEqual(emitted, []);
  assert.equal(
    (AGENT_EMITTABLE_EVENT_TYPES as readonly string[]).includes(
      "release.published",
    ),
    false,
  );
});

test("an agent that stops without finishing has not succeeded", async () => {
  const { executor, sink } = harness();
  const result = await agent({
    name: "abandoned",
    calls: [
      {
        tool: "read_context",
        arguments: { resourceKind: "work_item", resourceRef: "work_demo_0001" },
      },
    ],
  }).execute(INSTRUCTION, capabilities(), executor, sink);

  assert.equal(result.outcome, "failed");
  assert.equal(result.failureCode, "AGENT_DID_NOT_FINISH");
  assert.equal(result.retryable, true);
});

test("an unscripted work item does not silently succeed", async () => {
  const { executor, sink } = harness();
  const result = await new FixtureAgentRuntime({ scripts: {} }).execute(
    INSTRUCTION,
    capabilities(),
    executor,
    sink,
  );
  assert.equal(result.outcome, "failed");
  assert.equal(result.failureCode, "AGENT_DID_NOT_FINISH");
});
