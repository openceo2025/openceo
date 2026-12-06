import type {
  AgentEmittableEventType,
  AgentToolName,
} from "@openceo/contracts";

/**
 * The agent runtime port.
 *
 * An agent, to the rest of this system, is something that is given an
 * instruction and a set of tools it may use, and that produces tool calls and a
 * result. No type here comes from a provider SDK, and none may: `LLM-001` binds
 * one official SDK behind this interface, and every other adapter has to fit
 * the same shape or the port has stopped being a boundary (INV-007).
 *
 * Nothing here mentions a model, a prompt, a token count, or a price. Those are
 * an adapter's concern. What the Control Plane needs to know is which tools
 * were used, what they were asked to do, and whether the work finished.
 */

/**
 * What an agent is permitted to do, stated in advance.
 *
 * Deny by default: a tool that is not listed cannot be called, and the check
 * happens before the arguments are even validated (INV-008). A capability grant
 * is data, not code, so it can be recorded alongside the run and audited later.
 */
export interface AgentCapabilities {
  readonly tools: readonly AgentToolName[];
  /** Hard ceiling on tool calls, so a loop cannot become an open-ended bill. */
  readonly maximumToolCalls: number;
}

export interface AgentInstruction {
  readonly runId: string;
  readonly workItemId: string;
  readonly correlationId: string;
  /** A short, Control Plane authored description of the assignment. */
  readonly objective: string;
}

/** One thing an agent asked to do. The name and arguments are both proposals. */
export interface AgentToolCall {
  readonly tool: string;
  readonly arguments: unknown;
}

/**
 * Where an agent's observations go.
 *
 * The sink takes an event type and a payload, not a finished envelope: sequence
 * numbers, identifiers, and timestamps belong to the Control Plane. An agent
 * that could choose its own sequence numbers could rewrite the order of a
 * stream it does not own.
 */
export interface AgentEventSink {
  emit(eventType: AgentEmittableEventType, payload: unknown): void;
}

/** Performs one validated tool call. Implemented by the sandbox adapter. */
export interface AgentToolExecutor {
  invoke(
    tool: AgentToolName,
    toolArguments: Readonly<Record<string, unknown>>,
  ): Promise<AgentToolEffect>;
}

/**
 * What running a tool actually did, in terms of facts to publish.
 *
 * The executor decides what happened; the agent runtime only decides that it
 * was allowed to be asked. Keeping those apart is what stops a fake agent from
 * being able to assert a file was written when nothing wrote one.
 */
export interface AgentToolEffect {
  readonly events: readonly {
    readonly eventType: AgentEmittableEventType;
    readonly payload: Readonly<Record<string, unknown>>;
  }[];
}

export type AgentResult =
  | {
      readonly outcome: "succeeded";
      readonly summaryCode: string;
      readonly toolCalls: number;
    }
  | {
      readonly outcome: "failed";
      /** A stable code. Never a provider message or a model's own words. */
      readonly failureCode: AgentFailureCode;
      readonly retryable: boolean;
      readonly toolCalls: number;
    };

/**
 * Why an agent run stopped, as codes a workflow can branch on.
 *
 * A provider's error text is not among them. It is untrusted, it often quotes
 * the prompt or the credential that failed, and a workflow cannot make a
 * decision from prose (INV-008, INV-016).
 */
export const AGENT_FAILURE_CODES = [
  "TOOL_NOT_PERMITTED",
  "TOOL_UNKNOWN",
  "TOOL_ARGUMENTS_INVALID",
  "TOOL_CALL_LIMIT_REACHED",
  "EVENT_NOT_PERMITTED",
  "AGENT_DID_NOT_FINISH",
] as const;

export type AgentFailureCode = (typeof AGENT_FAILURE_CODES)[number];

export interface AgentRuntime {
  execute(
    instruction: AgentInstruction,
    capabilities: AgentCapabilities,
    executor: AgentToolExecutor,
    sink: AgentEventSink,
  ): Promise<AgentResult>;
}
