import {
  AGENT_TOOL_SCHEMAS,
  isAgentEmittableEventType,
  isAgentToolName,
  validateAgainst,
} from "@openceo/contracts";
import type { AgentToolName } from "@openceo/contracts";
import type {
  AgentCapabilities,
  AgentEventSink,
  AgentFailureCode,
  AgentInstruction,
  AgentResult,
  AgentRuntime,
  AgentToolCall,
  AgentToolExecutor,
} from "./port.ts";

/**
 * An agent whose decisions come from a fixture instead of a model.
 *
 * The point is not to imitate a model. It is to exercise everything around one:
 * the capability check, the argument validation, the tool call limit, the event
 * allowlist, and the result contract. A fixture makes those paths reproducible,
 * which a model never is, and it lets a test state exactly which malformed call
 * it is checking (INV-018).
 *
 * The guards here are the real ones. They are not relaxed for the fake, because
 * a fake that skips validation would leave `LLM-001` as the first place any of
 * it is ever run — against a live provider.
 */

/** A scripted sequence of tool calls, standing in for a model's decisions. */
export interface AgentScript {
  readonly name: string;
  readonly calls: readonly AgentToolCall[];
}

export interface FakeAgentOptions {
  /** Scripts by work item identifier, so one fake serves several scenarios. */
  readonly scripts: Readonly<Record<string, AgentScript>>;
  /** Used when no script names the work item. */
  readonly fallback?: AgentScript;
}

export class FixtureAgentRuntime implements AgentRuntime {
  readonly #scripts: Readonly<Record<string, AgentScript>>;
  readonly #fallback: AgentScript | undefined;

  constructor(options: FakeAgentOptions) {
    this.#scripts = options.scripts;
    this.#fallback = options.fallback;
  }

  async execute(
    instruction: AgentInstruction,
    capabilities: AgentCapabilities,
    executor: AgentToolExecutor,
    sink: AgentEventSink,
  ): Promise<AgentResult> {
    const script =
      this.#scripts[instruction.workItemId] ?? this.#fallback ?? null;
    if (script === null) {
      return failure("AGENT_DID_NOT_FINISH", false, 0);
    }

    const permitted = new Set<string>(capabilities.tools);
    let toolCalls = 0;

    for (const call of script.calls) {
      if (toolCalls >= capabilities.maximumToolCalls) {
        // The limit is a stop, not a warning. An agent that keeps calling tools
        // keeps spending, and the ceiling is the only thing that bounds it.
        return failure("TOOL_CALL_LIMIT_REACHED", false, toolCalls);
      }
      toolCalls += 1;

      if (!isAgentToolName(call.tool)) {
        return failure("TOOL_UNKNOWN", false, toolCalls);
      }
      // Permission before shape. An agent must not learn the argument schema of
      // a tool it was never granted, and validating first would tell it.
      if (!permitted.has(call.tool)) {
        return failure("TOOL_NOT_PERMITTED", false, toolCalls);
      }

      const validation = validateAgainst(
        AGENT_TOOL_SCHEMAS[call.tool],
        call.arguments,
      );
      if (!validation.valid) {
        return failure("TOOL_ARGUMENTS_INVALID", false, toolCalls);
      }

      if (call.tool === "finish") {
        const finished = call.arguments as { summaryCode: string };
        return Object.freeze({
          outcome: "succeeded" as const,
          summaryCode: finished.summaryCode,
          toolCalls,
        });
      }

      const effect = await executor.invoke(
        call.tool satisfies AgentToolName,
        call.arguments as Readonly<Record<string, unknown>>,
      );

      for (const event of effect.events) {
        // A second check, on the way out. An executor is an adapter like any
        // other, and the one thing an agent-caused event may never be is a
        // claim about the outside world that nobody confirmed — `release.published`
        // above all (INV-001).
        if (!isAgentEmittableEventType(event.eventType)) {
          return failure("EVENT_NOT_PERMITTED", false, toolCalls);
        }
        sink.emit(event.eventType, event.payload);
      }
    }

    // Running out of script is not success. An agent that stopped without
    // saying it finished has left the work in an unknown state, and treating
    // that as done is how a half-finished run gets accepted.
    return failure("AGENT_DID_NOT_FINISH", true, toolCalls);
  }
}

function failure(
  failureCode: AgentFailureCode,
  retryable: boolean,
  toolCalls: number,
): AgentResult {
  return Object.freeze({
    outcome: "failed" as const,
    failureCode,
    retryable,
    toolCalls,
  });
}
