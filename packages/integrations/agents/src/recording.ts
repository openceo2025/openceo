import type {
  ClaudeTransport,
  ProviderFailureCode,
  ProviderRequest,
  ProviderResult,
  ProviderStopReason,
  ProviderTurn,
  ProviderUsage,
} from "./port.ts";

/**
 * A transport that replays scripted turns.
 *
 * It is not a simplified model. It produces the things a model actually
 * produces and that the loop has to survive: a tool it was never granted, a
 * tool that does not exist, arguments that do not validate, several calls in
 * one turn, prose with no call at all, a refusal, and a provider that is
 * simply down. A double that only produced well-formed calls would leave every
 * one of those branches first exercised against a live provider (INV-018).
 *
 * It also records what it was asked for, so a test can assert that the loop
 * sent the tools it was supposed to send and nothing else.
 */

/** One scripted turn, or a failure instead of one. */
export type RecordedTurn =
  | {
      readonly kind: "turn";
      readonly stopReason?: ProviderStopReason | undefined;
      readonly text?: string | undefined;
      readonly toolCalls?:
        readonly { name: string; input: unknown; id?: string }[] | undefined;
      readonly usage?: Partial<ProviderUsage> | undefined;
      /** Model reported back, when a fallback answered instead. */
      readonly model?: string | undefined;
    }
  | {
      readonly kind: "failed";
      readonly code: ProviderFailureCode;
      readonly retryable?: boolean | undefined;
    };

export interface RecordingClaudeTransportOptions {
  readonly turns: readonly RecordedTurn[];
  /** Delay before answering, so a test can cancel mid-flight. */
  readonly settle?: (() => Promise<void>) | undefined;
}

export class RecordingClaudeTransport implements ClaudeTransport {
  readonly #turns: readonly RecordedTurn[];
  readonly #settle: (() => Promise<void>) | undefined;
  readonly requests: ProviderRequest[] = [];
  #at = 0;

  constructor(options: RecordingClaudeTransportOptions) {
    this.#turns = options.turns;
    this.#settle = options.settle;
  }

  /** How many turns the loop asked for. */
  get calls(): number {
    return this.#at;
  }

  async send(request: ProviderRequest): Promise<ProviderResult> {
    // Recorded as a copy. The loop keeps one growing conversation and hands
    // the same array to every turn; a real transport serialises it on the spot,
    // so a recording that kept the reference would show every earlier request
    // as though it had been the last one.
    this.requests.push({
      ...request,
      messages: request.messages.map((message) => ({
        role: message.role,
        content: [...message.content],
      })),
      tools: [...request.tools],
    });
    if (this.#settle) await this.#settle();

    // Cancellation is checked after settling, because that is where a real
    // transport notices it: the abort arrives while the request is in flight.
    if (request.signal?.aborted) {
      return { kind: "failed", code: "PROVIDER_CANCELLED", retryable: false };
    }

    const recorded = this.#turns[this.#at];
    this.#at += 1;
    if (recorded === undefined) {
      // Running out is an answer. A script that repeated its last turn would
      // let a loop with no bound look like one that has a bound.
      return { kind: "failed", code: "PROVIDER_UNAVAILABLE", retryable: false };
    }
    if (recorded.kind === "failed") {
      return {
        kind: "failed",
        code: recorded.code,
        retryable: recorded.retryable ?? false,
      };
    }

    const calls = (recorded.toolCalls ?? []).map((call, index) => ({
      id: call.id ?? `toolu_${String(this.#at)}_${String(index)}`,
      name: call.name,
      input: call.input,
    }));
    const turn: ProviderTurn = {
      model: recorded.model ?? request.model,
      stopReason:
        recorded.stopReason ?? (calls.length > 0 ? "tool_use" : "end_turn"),
      toolCalls: calls,
      text: recorded.text ?? "",
      usage: {
        inputTokens: recorded.usage?.inputTokens ?? 1_000,
        outputTokens: recorded.usage?.outputTokens ?? 200,
        cacheReadTokens: recorded.usage?.cacheReadTokens ?? 0,
        cacheWriteTokens: recorded.usage?.cacheWriteTokens ?? 0,
      },
    };
    return { kind: "turn", turn };
  }
}
