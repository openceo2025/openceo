import assert from "node:assert/strict";
import { test } from "node:test";

import type {
  AgentCapabilities,
  AgentInstruction,
  AgentToolEffect,
  AgentToolExecutor,
} from "@openceo/agent-runtime";
import type { AgentEmittableEventType } from "@openceo/contracts";

import { ClaudeAgentRuntime, ClaudeModelNotPricedError } from "./adapter.ts";
import type { AgentUsageReport } from "./adapter.ts";
import { RecordingClaudeTransport } from "./recording.ts";
import type { RecordedTurn } from "./recording.ts";

/**
 * The loop, driven the way a model drives it.
 *
 * Every one of these replays scripted turns through the real adapter, with the
 * real capability check, the real schema validation, and the real executor
 * contract. No key, no socket, no cost (INV-018). What they fix is the part
 * that must not be first exercised against a live provider: what happens when
 * a model asks for something it was not given.
 */

const INSTRUCTION: AgentInstruction = {
  runId: "run_demo_0001",
  workItemId: "work_demo_0001",
  correlationId: "corr_demo_0001",
  objective: "Add the office scene skeleton.",
};

const CAPABILITIES: AgentCapabilities = {
  tools: ["read_context", "write_file", "run_command", "finish"],
  maximumToolCalls: 8,
};

const DIGEST =
  "sha256:0000000300000003000000030000000300000003000000030000000300000003";

/** An executor that records what it was asked and reports plausible effects. */
function executor(
  events: Partial<
    Record<
      string,
      readonly {
        eventType: string;
        payload: Readonly<Record<string, unknown>>;
      }[]
    >
  > = {},
): AgentToolExecutor & { invoked: string[] } {
  const invoked: string[] = [];
  return {
    invoked,
    async invoke(tool): Promise<AgentToolEffect> {
      invoked.push(tool);
      return {
        events: (events[tool] ??
          DEFAULT_EFFECTS[tool] ??
          []) as AgentToolEffect["events"],
      };
    },
  };
}

const DEFAULT_EFFECTS: Readonly<
  Record<
    string,
    readonly {
      eventType: AgentEmittableEventType;
      payload: Readonly<Record<string, unknown>>;
    }[]
  >
> = {
  read_context: [
    {
      eventType: "context.read",
      payload: {
        resourceKind: "work_item",
        resourceRef: "work_demo_0001",
        contentDigest: DIGEST,
      },
    },
  ],
  write_file: [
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
  run_command: [
    {
      eventType: "command.started",
      payload: {
        program: "pnpm",
        argumentCount: 1,
        commandDigest: DIGEST,
        workingDirectory: "apps/web",
      },
    },
  ],
};

const READ_CONTEXT = {
  name: "read_context",
  input: { resourceKind: "work_item", resourceRef: "work_demo_0001" },
};
const WRITE_FILE = {
  name: "write_file",
  input: {
    projectRelativePath: "src/office/scene.ts",
    contents: "export const officeScene = { version: 1 };\n",
  },
};
const FINISH = {
  name: "finish",
  input: { summaryCode: "SCENE_SKELETON_ADDED", filesChanged: 1 },
};

interface Ran {
  readonly result: Awaited<ReturnType<ClaudeAgentRuntime["execute"]>>;
  readonly emitted: { eventType: string }[];
  readonly transport: RecordingClaudeTransport;
  readonly tools: string[];
  readonly usage: AgentUsageReport[];
}

async function run(
  turns: readonly RecordedTurn[],
  options: {
    capabilities?: AgentCapabilities;
    costCeilingCents?: number;
    maximumTurns?: number;
    signal?: AbortSignal;
    settle?: () => Promise<void>;
    model?: string;
  } = {},
): Promise<Ran> {
  const transport = new RecordingClaudeTransport({
    turns,
    ...(options.settle === undefined ? {} : { settle: options.settle }),
  });
  const emitted: { eventType: string }[] = [];
  const usage: AgentUsageReport[] = [];
  const acting = executor();
  const runtime = new ClaudeAgentRuntime({
    transport,
    model: options.model ?? "claude-sonnet-5",
    maximumTurns: options.maximumTurns ?? 6,
    maximumOutputTokens: 8_000,
    ...(options.costCeilingCents === undefined
      ? {}
      : { costCeilingCents: options.costCeilingCents }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
    onUsage: (report) => usage.push(report),
  });

  const result = await runtime.execute(
    INSTRUCTION,
    options.capabilities ?? CAPABILITIES,
    acting,
    { emit: (eventType) => emitted.push({ eventType }) },
  );
  return { result, emitted, transport, tools: acting.invoked, usage };
}

test("a scripted run calls its tools and finishes", async () => {
  const ran = await run([
    { kind: "turn", toolCalls: [READ_CONTEXT] },
    { kind: "turn", toolCalls: [WRITE_FILE] },
    { kind: "turn", toolCalls: [FINISH] },
  ]);

  assert.equal(ran.result.outcome, "succeeded");
  if (ran.result.outcome !== "succeeded") return;
  assert.equal(ran.result.summaryCode, "SCENE_SKELETON_ADDED");
  assert.deepEqual(ran.tools, ["read_context", "write_file"]);
  assert.deepEqual(
    ran.emitted.map((one) => one.eventType),
    ["context.read", "file.written"],
  );
});

test("several tool calls in one turn all run, in order", async () => {
  // The model is allowed to ask for more than one thing at a time, and every
  // result has to go back in a single reply or it stops doing it.
  const ran = await run([
    { kind: "turn", toolCalls: [READ_CONTEXT, WRITE_FILE] },
    { kind: "turn", toolCalls: [FINISH] },
  ]);
  assert.equal(ran.result.outcome, "succeeded");
  assert.deepEqual(ran.tools, ["read_context", "write_file"]);

  const reply = ran.transport.requests[1]?.messages.at(-1);
  assert.equal(reply?.role, "user");
  assert.equal(reply?.content.length, 2, "both results in one message");
});

test("a tool the model was not granted stops the run", async () => {
  // Deny by default. The grant is the whole permission model (INV-008).
  const ran = await run([{ kind: "turn", toolCalls: [WRITE_FILE] }], {
    capabilities: { tools: ["read_context", "finish"], maximumToolCalls: 8 },
  });
  assert.deepEqual(ran.result, {
    outcome: "failed",
    failureCode: "TOOL_NOT_PERMITTED",
    retryable: false,
    toolCalls: 1,
  });
  assert.deepEqual(ran.tools, [], "nothing ran");
});

test("a tool that does not exist is refused before permission is read", async () => {
  const ran = await run([
    { kind: "turn", toolCalls: [{ name: "delete_production", input: {} }] },
  ]);
  assert.equal(
    ran.result.outcome === "failed" ? ran.result.failureCode : null,
    "TOOL_UNKNOWN",
  );
});

test("arguments that do not validate never reach the executor", async () => {
  // Model output is untrusted input. The schema the model was shown is the
  // schema its arguments are checked against, so this is a real refusal and
  // not a disagreement between two copies of a shape.
  const ran = await run([
    {
      kind: "turn",
      toolCalls: [{ name: "write_file", input: { projectRelativePath: 7 } }],
    },
  ]);
  assert.equal(
    ran.result.outcome === "failed" ? ran.result.failureCode : null,
    "TOOL_ARGUMENTS_INVALID",
  );
  assert.deepEqual(ran.tools, []);
});

test("an executor that reports a forbidden event stops the run", async () => {
  // An adapter is not more trusted than a model. `release.published` is a fact
  // a publisher reports, and nothing in a run may assert it (INV-001).
  const transport = new RecordingClaudeTransport({
    turns: [{ kind: "turn", toolCalls: [WRITE_FILE] }],
  });
  const emitted: string[] = [];
  const runtime = new ClaudeAgentRuntime({
    transport,
    model: "claude-sonnet-5",
    maximumTurns: 4,
    maximumOutputTokens: 4_000,
  });
  const result = await runtime.execute(
    INSTRUCTION,
    CAPABILITIES,
    {
      async invoke() {
        return {
          events: [
            { eventType: "release.published", payload: {} },
          ] as unknown as AgentToolEffect["events"],
        };
      },
    },
    { emit: (eventType) => emitted.push(eventType) },
  );
  assert.equal(
    result.outcome === "failed" ? result.failureCode : null,
    "EVENT_NOT_PERMITTED",
  );
  assert.deepEqual(emitted, []);
});

test("prose with no tool call is not a result", async () => {
  // A model that says it finished has not finished. The only thing that ends a
  // run successfully is the finish tool.
  const ran = await run([
    {
      kind: "turn",
      text: "I have completed the work.",
      stopReason: "end_turn",
    },
  ]);
  assert.equal(
    ran.result.outcome === "failed" ? ran.result.failureCode : null,
    "AGENT_DID_NOT_FINISH",
  );
});

test("a refusal ends the run without a tool call", async () => {
  const ran = await run([{ kind: "turn", stopReason: "refusal" }]);
  assert.equal(ran.result.outcome, "failed");
  assert.equal(ran.transport.calls, 1, "it did not try again");
});

test("the tool call ceiling is a stop, not a warning", async () => {
  const ran = await run(
    [
      { kind: "turn", toolCalls: [READ_CONTEXT] },
      { kind: "turn", toolCalls: [READ_CONTEXT] },
      { kind: "turn", toolCalls: [READ_CONTEXT] },
    ],
    { capabilities: { tools: CAPABILITIES.tools, maximumToolCalls: 2 } },
  );
  assert.equal(
    ran.result.outcome === "failed" ? ran.result.failureCode : null,
    "TOOL_CALL_LIMIT_REACHED",
  );
  assert.equal(ran.tools.length, 2);
});

test("running out of turns fails rather than succeeding quietly", async () => {
  const ran = await run(
    [
      { kind: "turn", toolCalls: [READ_CONTEXT] },
      { kind: "turn", toolCalls: [READ_CONTEXT] },
    ],
    { maximumTurns: 2 },
  );
  assert.equal(
    ran.result.outcome === "failed" ? ran.result.failureCode : null,
    "AGENT_DID_NOT_FINISH",
  );
  assert.equal(ran.transport.calls, 2);
});

test("usage is reported per turn, and accumulates", async () => {
  const ran = await run([
    {
      kind: "turn",
      toolCalls: [READ_CONTEXT],
      usage: { inputTokens: 1_000_000, outputTokens: 0 },
    },
    {
      kind: "turn",
      toolCalls: [FINISH],
      usage: { inputTokens: 0, outputTokens: 1_000_000 },
    },
  ]);

  assert.equal(ran.usage.length, 2);
  // Sonnet 5: $2/MTok input, $10/MTok output, checked 2026-08-25.
  assert.equal(ran.usage[0]?.costCents, 200);
  assert.equal(ran.usage[1]?.costCents, 1_000);
  assert.equal(ran.usage[1]?.cumulativeCostCents, 1_200);
  assert.equal(ran.usage[0]?.runId, INSTRUCTION.runId);
});

test("usage carries counts and no conversation", async () => {
  // Telemetry that copied the prompt would be a second store of everything the
  // run was told, outside every rule about the first one (INV-016).
  const ran = await run([{ kind: "turn", toolCalls: [FINISH] }]);
  const report = ran.usage[0];
  assert.ok(report);
  assert.deepEqual(Object.keys(report.usage).sort(), [
    "cacheReadTokens",
    "cacheWriteTokens",
    "inputTokens",
    "outputTokens",
  ]);
  assert.ok(
    !JSON.stringify(report).includes(INSTRUCTION.objective),
    "the objective must not travel with usage",
  );
});

test("the cost ceiling stops the run once it is reached", async () => {
  const ran = await run(
    [
      {
        kind: "turn",
        toolCalls: [READ_CONTEXT],
        usage: { inputTokens: 1_000_000, outputTokens: 0 },
      },
      { kind: "turn", toolCalls: [FINISH] },
    ],
    { costCeilingCents: 150 },
  );

  assert.equal(
    ran.result.outcome === "failed" ? ran.result.failureCode : null,
    "TOOL_CALL_LIMIT_REACHED",
  );
  assert.equal(ran.transport.calls, 1, "the next turn never happened");
});

test("a provider failure becomes a code, and says whether to retry", async () => {
  const rateLimited = await run([
    { kind: "failed", code: "PROVIDER_RATE_LIMITED", retryable: true },
  ]);
  assert.deepEqual(rateLimited.result, {
    outcome: "failed",
    failureCode: "AGENT_DID_NOT_FINISH",
    retryable: true,
    toolCalls: 0,
  });

  const refused = await run([
    { kind: "failed", code: "PROVIDER_NOT_AUTHORIZED" },
  ]);
  assert.equal(
    refused.result.outcome === "failed" ? refused.result.retryable : null,
    false,
    "a credential problem is not fixed by asking again",
  );
});

test("this adapter never retries; that is the workflow's decision", async () => {
  const ran = await run([
    { kind: "failed", code: "PROVIDER_OVERLOADED", retryable: true },
    { kind: "turn", toolCalls: [FINISH] },
  ]);
  assert.equal(ran.transport.calls, 1);
  assert.equal(ran.result.outcome, "failed");
});

test("cancelling in flight fails the run", async () => {
  // A cancelled run must never report success. The abort arrives while the
  // request is out, which is where a real one arrives.
  const controller = new AbortController();
  const ran = await run([{ kind: "turn", toolCalls: [FINISH] }], {
    signal: controller.signal,
    settle: async () => {
      controller.abort();
    },
  });
  assert.equal(ran.result.outcome, "failed");
  assert.equal(ran.tools.length, 0);
});

test("cancelling before the first turn asks the provider for nothing", async () => {
  const controller = new AbortController();
  controller.abort();
  const ran = await run([{ kind: "turn", toolCalls: [FINISH] }], {
    signal: controller.signal,
  });
  assert.equal(ran.transport.calls, 0, "no request, no bill");
  assert.equal(ran.result.outcome, "failed");
});

test("the model is offered exactly the tools it was granted", async () => {
  const ran = await run([{ kind: "turn", toolCalls: [FINISH] }], {
    capabilities: { tools: ["read_context", "finish"], maximumToolCalls: 4 },
  });
  const offered = ran.transport.requests[0]?.tools.map((one) => one.name);
  assert.deepEqual(offered, ["read_context", "finish"]);
});

test("a tool result carries a count, never the payload", async () => {
  // Whatever goes back becomes part of the next request's prompt. A payload
  // echoed there is a payload paid for again and stored again (INV-016).
  const ran = await run([
    { kind: "turn", toolCalls: [WRITE_FILE] },
    { kind: "turn", toolCalls: [FINISH] },
  ]);
  const reply = ran.transport.requests[1]?.messages.at(-1);
  const block = reply?.content[0];
  assert.equal(block?.type, "tool_result");
  if (block?.type !== "tool_result") return;
  assert.equal(block.content, "recorded 1 event(s)");
  assert.ok(!block.content.includes("scene.ts"));
});

test("the system prompt does not change between turns", async () => {
  // A system prompt that varies per turn cannot be cached, and a cache miss on
  // every turn is the most expensive mistake available here.
  const ran = await run([
    { kind: "turn", toolCalls: [READ_CONTEXT] },
    { kind: "turn", toolCalls: [FINISH] },
  ]);
  assert.equal(
    ran.transport.requests[0]?.system,
    ran.transport.requests[1]?.system,
  );
  assert.ok(
    !ran.transport.requests[0]?.system.includes(INSTRUCTION.workItemId),
    "what varies per run belongs in the message, not the prefix",
  );
});

test("a model with no verified rates cannot be selected", () => {
  // An unpriced model is a run whose ceiling nobody can enforce (INV-017).
  assert.throws(
    () =>
      new ClaudeAgentRuntime({
        transport: new RecordingClaudeTransport({ turns: [] }),
        model: "claude-latest",
        maximumTurns: 4,
        maximumOutputTokens: 4_000,
      }),
    ClaudeModelNotPricedError,
  );
});
