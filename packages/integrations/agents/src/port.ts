/**
 * The provider-shaped port this adapter runs on.
 *
 * Not one type here comes from a provider SDK, and none may. `INV-007` is the
 * reason: an SDK type that reaches the loop reaches the tests, and then the
 * only way to change provider is to change the loop. The SDK is confined to
 * `live.ts`, which turns its values into these and its errors into codes.
 *
 * It is also what makes the normal test path offline. `RecordingClaudeTransport`
 * implements this interface and replays scripted turns, so the guards, the
 * ceiling, the validation, and the failure branches are all exercised without a
 * key or a socket (INV-018).
 */

/** One message in the conversation the adapter maintains. */
export interface ProviderMessage {
  readonly role: "user" | "assistant";
  readonly content: readonly ProviderBlock[];
}

export type ProviderBlock =
  | { readonly type: "text"; readonly text: string }
  | {
      readonly type: "tool_use";
      readonly id: string;
      readonly name: string;
      readonly input: unknown;
    }
  | {
      readonly type: "tool_result";
      readonly toolUseId: string;
      readonly content: string;
      readonly isError: boolean;
    };

/** A tool offered to the model, as a name, a sentence, and a JSON Schema. */
export interface ProviderTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: Readonly<Record<string, unknown>>;
}

export interface ProviderRequest {
  readonly model: string;
  readonly maxOutputTokens: number;
  readonly system: string;
  readonly messages: readonly ProviderMessage[];
  readonly tools: readonly ProviderTool[];
  /** How hard the model should work. One dial, passed through unread. */
  readonly effort?: "low" | "medium" | "high" | "xhigh" | "max" | undefined;
  /** Cancels the request in flight. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * What the model spent.
 *
 * Counts only. No prompt, no completion, no tool arguments — telemetry must
 * not become a copy of the conversation (INV-016). Turning these into money is
 * the ledger's job, not this adapter's (LED-001).
 */
export interface ProviderUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
}

/** Why the model stopped, reduced to what the loop branches on. */
export type ProviderStopReason =
  "tool_use" | "end_turn" | "max_tokens" | "refusal" | "unknown";

export interface ProviderTurn {
  readonly model: string;
  readonly stopReason: ProviderStopReason;
  readonly toolCalls: readonly {
    readonly id: string;
    readonly name: string;
    readonly input: unknown;
  }[];
  /**
   * What the model said in prose.
   *
   * Carried so the adapter can echo it back as conversation and so a caller
   * can log it deliberately. It is never a fact: nothing downstream may treat
   * it as evidence that anything happened (INV-001).
   */
  readonly text: string;
  readonly usage: ProviderUsage;
}

/**
 * Why a request failed, as stable codes.
 *
 * A provider's message routinely quotes the prompt or names the credential
 * that failed, so it never leaves the adapter (INV-008, INV-016).
 */
export const PROVIDER_FAILURE_CODES = [
  "PROVIDER_NOT_AUTHORIZED",
  "PROVIDER_RATE_LIMITED",
  "PROVIDER_OVERLOADED",
  "PROVIDER_REQUEST_INVALID",
  "PROVIDER_UNAVAILABLE",
  "PROVIDER_CANCELLED",
] as const;

export type ProviderFailureCode = (typeof PROVIDER_FAILURE_CODES)[number];

export type ProviderResult =
  | { readonly kind: "turn"; readonly turn: ProviderTurn }
  | {
      readonly kind: "failed";
      readonly code: ProviderFailureCode;
      readonly retryable: boolean;
    };

/** The smallest provider-shaped port the loop needs. */
export interface ClaudeTransport {
  send(request: ProviderRequest): Promise<ProviderResult>;
}
