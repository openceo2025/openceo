import type {
  AgentCapabilities,
  AgentEventSink,
  AgentFailureCode,
  AgentInstruction,
  AgentResult,
  AgentRuntime,
  AgentToolExecutor,
} from "@openceo/agent-runtime";
import {
  AGENT_TOOL_SCHEMAS,
  isAgentEmittableEventType,
  isAgentToolName,
  validateAgainst,
} from "@openceo/contracts";
import type { AgentToolName } from "@openceo/contracts";

import type {
  ClaudeTransport,
  ProviderBlock,
  ProviderMessage,
  ProviderTool,
  ProviderUsage,
} from "./port.ts";
import { costInCents, ratesFor } from "./pricing.ts";
import type { ModelRates } from "./pricing.ts";

/**
 * A Claude tool-use loop, behind the agent port.
 *
 * The model chooses; this class decides whether the choice is allowed, and the
 * executor is the only thing that actually does anything. That separation is
 * the whole design: a model that says it wrote a file has not written one, and
 * nothing here lets its say-so become an event (INV-001).
 *
 * The guards are the same ones, in the same order, as `FixtureAgentRuntime`:
 * the ceiling first, then whether the tool exists, then whether it was granted,
 * then whether the arguments validate, and the event allowlist on the way back
 * out. The order is not cosmetic — checking permission before shape means a
 * model cannot learn the argument schema of a tool it was never given, by
 * reading which error it got (INV-008).
 *
 * What is deliberately absent: retries, prompt engineering that depends on the
 * work item, and any interpretation of the model's prose. A retry belongs to
 * the workflow, which knows about attempts and idempotency; this class reports
 * a failure code and stops.
 */

export interface ClaudeAgentOptions {
  readonly transport: ClaudeTransport;
  /** Exact model identifier. Must have verified rates (INV-017). */
  readonly model: string;
  /** Stops the loop even if the model has not finished. */
  readonly maximumTurns: number;
  readonly maximumOutputTokens: number;
  /** Stops the loop once the run has cost this much, in US cents. */
  readonly costCeilingCents?: number | undefined;
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max" | undefined;
  /**
   * Told what each turn spent.
   *
   * A callback rather than a telemetry dependency, because where usage goes is
   * the composition root's decision and this package must not acquire an
   * opinion about observability to report a number.
   */
  readonly onUsage?: ((usage: AgentUsageReport) => void) | undefined;
  /** Cancels the run. An aborted run fails; it never reports success. */
  readonly signal?: AbortSignal | undefined;
}

/** One turn's spending, in counts and in whole cents. */
export interface AgentUsageReport {
  readonly runId: string;
  readonly correlationId: string;
  readonly model: string;
  readonly turn: number;
  readonly usage: ProviderUsage;
  readonly costCents: number;
  /** Everything this run has spent so far, including this turn. */
  readonly cumulativeCostCents: number;
}

/**
 * Failure codes this adapter adds to the port's own.
 *
 * They are separate from `AgentFailureCode` in name only — the port's type is
 * what a workflow branches on, so each of these maps onto one of its members
 * and the provider detail travels in telemetry, not in the result.
 */
const PROVIDER_FAILURE_TO_AGENT: Readonly<Record<string, AgentFailureCode>> = {
  PROVIDER_NOT_AUTHORIZED: "AGENT_DID_NOT_FINISH",
  PROVIDER_RATE_LIMITED: "AGENT_DID_NOT_FINISH",
  PROVIDER_OVERLOADED: "AGENT_DID_NOT_FINISH",
  PROVIDER_REQUEST_INVALID: "AGENT_DID_NOT_FINISH",
  PROVIDER_UNAVAILABLE: "AGENT_DID_NOT_FINISH",
  PROVIDER_CANCELLED: "AGENT_DID_NOT_FINISH",
};

/** Which provider failures a later attempt could plausibly survive. */
const RETRYABLE: ReadonlySet<string> = new Set([
  "PROVIDER_RATE_LIMITED",
  "PROVIDER_OVERLOADED",
  "PROVIDER_UNAVAILABLE",
]);

export class ClaudeModelNotPricedError extends Error {
  constructor(model: string) {
    super(
      `No verified rates for ${model}; a run with no rate card has no enforceable ceiling.`,
    );
    this.name = "ClaudeModelNotPricedError";
  }
}

export class ClaudeAgentRuntime implements AgentRuntime {
  readonly #options: ClaudeAgentOptions;
  readonly #rates: ModelRates;

  constructor(options: ClaudeAgentOptions) {
    const rates = ratesFor(options.model);
    if (rates === null) throw new ClaudeModelNotPricedError(options.model);
    this.#options = options;
    this.#rates = rates;
  }

  async execute(
    instruction: AgentInstruction,
    capabilities: AgentCapabilities,
    executor: AgentToolExecutor,
    sink: AgentEventSink,
  ): Promise<AgentResult> {
    const permitted = new Set<string>(capabilities.tools);
    const tools = toolDefinitions(capabilities);
    const messages: ProviderMessage[] = [
      {
        role: "user",
        content: [{ type: "text", text: openingMessage(instruction) }],
      },
    ];

    let toolCalls = 0;
    let spent = 0;

    for (let turn = 1; turn <= this.#options.maximumTurns; turn += 1) {
      if (this.#options.signal?.aborted) {
        return failure("AGENT_DID_NOT_FINISH", false, toolCalls);
      }

      const result = await this.#options.transport.send({
        model: this.#options.model,
        maxOutputTokens: this.#options.maximumOutputTokens,
        system: SYSTEM_PROMPT,
        messages,
        tools,
        ...(this.#options.effort === undefined
          ? {}
          : { effort: this.#options.effort }),
        ...(this.#options.signal === undefined
          ? {}
          : { signal: this.#options.signal }),
      });

      if (result.kind === "failed") {
        // The code is what a workflow sees; the provider's own words never
        // travel with it.
        return failure(
          PROVIDER_FAILURE_TO_AGENT[result.code] ?? "AGENT_DID_NOT_FINISH",
          RETRYABLE.has(result.code),
          toolCalls,
        );
      }

      const cost = costInCents(this.#rates, result.turn.usage);
      spent += cost;
      this.#options.onUsage?.({
        runId: instruction.runId,
        correlationId: instruction.correlationId,
        model: result.turn.model,
        turn,
        usage: result.turn.usage,
        costCents: cost,
        cumulativeCostCents: spent,
      });

      const ceiling = this.#options.costCeilingCents;
      if (ceiling !== undefined && spent >= ceiling) {
        // Checked after the turn is paid for, because the turn already
        // happened. Stopping here is what keeps the next one from happening.
        return failure("TOOL_CALL_LIMIT_REACHED", false, toolCalls);
      }

      if (result.turn.stopReason === "refusal") {
        return failure("AGENT_DID_NOT_FINISH", false, toolCalls);
      }
      if (result.turn.toolCalls.length === 0) {
        // The model stopped talking without calling `finish`. Prose is not a
        // result, however confidently it is written.
        return failure("AGENT_DID_NOT_FINISH", false, toolCalls);
      }

      messages.push({
        role: "assistant",
        content: assistantBlocks(result.turn.text, result.turn.toolCalls),
      });

      const results: ProviderBlock[] = [];
      for (const call of result.turn.toolCalls) {
        if (toolCalls >= capabilities.maximumToolCalls) {
          return failure("TOOL_CALL_LIMIT_REACHED", false, toolCalls);
        }
        toolCalls += 1;

        if (!isAgentToolName(call.name)) {
          return failure("TOOL_UNKNOWN", false, toolCalls);
        }
        if (!permitted.has(call.name)) {
          return failure("TOOL_NOT_PERMITTED", false, toolCalls);
        }

        const validation = validateAgainst(
          AGENT_TOOL_SCHEMAS[call.name],
          call.input,
        );
        if (!validation.valid) {
          return failure("TOOL_ARGUMENTS_INVALID", false, toolCalls);
        }

        if (call.name === "finish") {
          const finished = call.input as { summaryCode: string };
          return Object.freeze({
            outcome: "succeeded" as const,
            summaryCode: finished.summaryCode,
            toolCalls,
          });
        }

        const effect = await executor.invoke(
          call.name satisfies AgentToolName,
          call.input as Readonly<Record<string, unknown>>,
        );

        for (const event of effect.events) {
          if (!isAgentEmittableEventType(event.eventType)) {
            return failure("EVENT_NOT_PERMITTED", false, toolCalls);
          }
          sink.emit(event.eventType, event.payload);
        }

        results.push({
          type: "tool_result",
          toolUseId: call.id,
          // What goes back to the model is the count of facts recorded, not
          // the facts. A payload echoed into the conversation is a payload
          // that ends up in the next request's prompt (INV-016).
          content: `recorded ${String(effect.events.length)} event(s)`,
          isError: false,
        });
      }

      messages.push({ role: "user", content: results });
    }

    // Out of turns. Not a provider failure and not a model failure — a bound
    // this build set, doing its job.
    return failure("AGENT_DID_NOT_FINISH", false, toolCalls);
  }
}

/**
 * The instruction, as the model receives it.
 *
 * Short and fixed. Everything that varies per run is in the message; nothing
 * that varies is in the system prompt, because a system prompt that changes
 * per run cannot be cached and a cache miss on every turn is the single most
 * expensive mistake available here.
 */
const SYSTEM_PROMPT = [
  "You are an engineer working inside a sandbox for the OpenCEO Control Plane.",
  "Use the tools you are given. Do not describe work you have not done: a claim in prose is not recorded and does not count.",
  "Call finish exactly once, when the objective is met or you cannot proceed.",
].join("\n");

function openingMessage(instruction: AgentInstruction): string {
  return [
    `Work item: ${instruction.workItemId}`,
    `Objective: ${instruction.objective}`,
  ].join("\n");
}

/**
 * The tools, described for the model.
 *
 * Built from `AGENT_TOOL_SCHEMAS` rather than restated, so the schema the
 * model is shown is the schema its arguments are validated against. Two copies
 * would mean the model is invited to produce something that is then refused.
 */
export function toolDefinitions(
  capabilities: AgentCapabilities,
): readonly ProviderTool[] {
  return capabilities.tools.map((tool) => ({
    name: tool,
    description: TOOL_DESCRIPTIONS[tool],
    inputSchema: AGENT_TOOL_SCHEMAS[tool] as Readonly<Record<string, unknown>>,
  }));
}

const TOOL_DESCRIPTIONS: Readonly<Record<AgentToolName, string>> = {
  read_context:
    "Read one named resource — a work item, a repository file, an artifact, or a Mind Atlas node. Returns provenance, not the bytes.",
  write_file:
    "Write one file in the sandbox workspace, at a path relative to the project root.",
  run_command:
    "Run one permitted program in the sandbox with an explicit argument vector.",
  finish:
    "End the run. Give a stable summary code and how many files you changed.",
};

function assistantBlocks(
  text: string,
  calls: readonly { id: string; name: string; input: unknown }[],
): readonly ProviderBlock[] {
  const blocks: ProviderBlock[] = [];
  if (text.trim() !== "") blocks.push({ type: "text", text });
  for (const call of calls) {
    blocks.push({
      type: "tool_use",
      id: call.id,
      name: call.name,
      input: call.input,
    });
  }
  return blocks;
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
