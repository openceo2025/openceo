import Anthropic from "@anthropic-ai/sdk";

import type { ApprovedLiveAgentPlan } from "./plan.ts";
import type {
  ClaudeTransport,
  ProviderFailureCode,
  ProviderRequest,
  ProviderResult,
  ProviderStopReason,
} from "./port.ts";

/**
 * The only file in this repository that imports a model provider's SDK.
 *
 * Everything the SDK produces is turned into this package's own types before
 * it leaves, and everything it throws is turned into a code. That is what
 * `INV-007` asks for, and it is also what makes the rest of the adapter
 * testable: the loop has never seen an SDK value, so a recorded transport
 * exercises the same code the live one does.
 *
 * Constructing this class is a decision to spend money. It therefore requires
 * an approved, cost-bound plan (INV-010) and an explicitly supplied API key —
 * never the ambient environment. Reading a credential out of the environment
 * would mean that whether a test costs money depends on which machine it runs
 * on, and that is exactly the accident `INV-018` exists to make impossible.
 *
 * Verified at implementation time (INV-017):
 * - `@anthropic-ai/sdk` 0.120.0, pinned exactly in this package's manifest and
 *   in the lockfile. Checked 2026-08-25 against
 *   https://registry.npmjs.org/@anthropic-ai/sdk/latest
 * - Model identifiers and prices: see `pricing.ts`, checked the same day.
 */

export interface LiveClaudeTransportOptions {
  /** The approved plan. Without one this class refuses to exist. */
  readonly approved: ApprovedLiveAgentPlan;
  /**
   * The key, passed in.
   *
   * Held only by the SDK client. It is never logged, never put in a URL, and
   * never included in a failure this class reports (INV-008).
   */
  readonly apiKey: string;
  /** Injected so a test can construct this class without a network. */
  readonly client?: AnthropicLike | undefined;
}

/**
 * The slice of the SDK this file uses.
 *
 * Narrowed to one method so that a test can supply a stand-in without
 * constructing a real client, and so that a reader can see the whole of this
 * adapter's dependency on the SDK in six lines.
 */
export interface AnthropicLike {
  readonly messages: {
    create(
      body: Record<string, unknown>,
      options?: Record<string, unknown>,
    ): Promise<unknown>;
  };
}

export class LiveTransportRefusedError extends Error {
  constructor(reason: string) {
    super(`The live Claude transport refused to be constructed: ${reason}.`);
    this.name = "LiveTransportRefusedError";
  }
}

export class LiveClaudeTransport implements ClaudeTransport {
  readonly #client: AnthropicLike;
  readonly #approved: ApprovedLiveAgentPlan;

  constructor(options: LiveClaudeTransportOptions) {
    if (options.apiKey.trim() === "") {
      throw new LiveTransportRefusedError("no API key was supplied");
    }
    if (options.approved.approvalId.trim() === "") {
      throw new LiveTransportRefusedError("the plan carries no approval");
    }
    this.#approved = options.approved;
    // The cast is the seam. `AnthropicLike` is the six lines of the SDK this
    // adapter uses; the real client satisfies them at runtime and its overloads
    // do not line up at the type level. Narrowing here rather than widening the
    // interface is what keeps the SDK's types out of everything else (INV-007).
    this.#client =
      options.client ??
      (new Anthropic({ apiKey: options.apiKey }) as unknown as AnthropicLike);
  }

  /** Which approval this transport is spending against. */
  get approvalId(): string {
    return this.#approved.approvalId;
  }

  async send(request: ProviderRequest): Promise<ProviderResult> {
    if (request.model !== this.#approved.plan.model) {
      // The approval was granted for one model at one price. Sending another
      // would spend under a permission nobody gave (INV-010).
      return {
        kind: "failed",
        code: "PROVIDER_REQUEST_INVALID",
        retryable: false,
      };
    }

    let response: unknown;
    try {
      response = await this.#client.messages.create(
        {
          model: request.model,
          max_tokens: request.maxOutputTokens,
          system: request.system,
          messages: request.messages.map(wireMessage),
          tools: request.tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            input_schema: tool.inputSchema,
          })),
          // Adaptive thinking, with the depth chosen by the plan. `effort`
          // lives inside `output_config`, not at the top level.
          thinking: { type: "adaptive" },
          ...(request.effort === undefined
            ? {}
            : { output_config: { effort: request.effort } }),
        },
        request.signal === undefined ? {} : { signal: request.signal },
      );
    } catch (thrown) {
      return { kind: "failed", ...classify(thrown) };
    }

    return { kind: "turn", turn: readTurn(response, request.model) };
  }
}

/** Turns one of this package's messages into the wire shape. */
function wireMessage(message: {
  role: "user" | "assistant";
  content: readonly {
    type: string;
    text?: string;
    id?: string;
    name?: string;
    input?: unknown;
    toolUseId?: string;
    content?: string;
    isError?: boolean;
  }[];
}): Record<string, unknown> {
  return {
    role: message.role,
    content: message.content.map((block) => {
      if (block.type === "text") return { type: "text", text: block.text };
      if (block.type === "tool_use") {
        return {
          type: "tool_use",
          id: block.id,
          name: block.name,
          input: block.input,
        };
      }
      return {
        type: "tool_result",
        tool_use_id: block.toolUseId,
        content: block.content,
        is_error: block.isError ?? false,
      };
    }),
  };
}

/**
 * Reads a response without trusting its shape.
 *
 * The provider is allowed to add block types and stop reasons this build has
 * never heard of. An unknown one becomes `"unknown"` rather than a crash: a
 * new field on their side must not take a run down on ours (INV-013).
 */
function readTurn(
  response: unknown,
  requestedModel: string,
): {
  model: string;
  stopReason: ProviderStopReason;
  toolCalls: readonly { id: string; name: string; input: unknown }[];
  text: string;
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
} {
  const value = (response ?? {}) as Record<string, unknown>;
  const blocks = Array.isArray(value["content"]) ? value["content"] : [];

  const toolCalls: { id: string; name: string; input: unknown }[] = [];
  const said: string[] = [];
  for (const raw of blocks) {
    const block = (raw ?? {}) as Record<string, unknown>;
    if (block["type"] === "text" && typeof block["text"] === "string") {
      said.push(block["text"]);
    }
    if (block["type"] === "tool_use") {
      toolCalls.push({
        id: String(block["id"] ?? ""),
        name: String(block["name"] ?? ""),
        input: block["input"],
      });
    }
  }

  const usage = (value["usage"] ?? {}) as Record<string, unknown>;
  return {
    model: typeof value["model"] === "string" ? value["model"] : requestedModel,
    stopReason: stopReasonOf(value["stop_reason"]),
    toolCalls,
    text: said.join("\n"),
    usage: {
      inputTokens: count(usage["input_tokens"]),
      outputTokens: count(usage["output_tokens"]),
      cacheReadTokens: count(usage["cache_read_input_tokens"]),
      cacheWriteTokens: count(usage["cache_creation_input_tokens"]),
    },
  };
}

function stopReasonOf(value: unknown): ProviderStopReason {
  if (value === "tool_use") return "tool_use";
  if (value === "end_turn") return "end_turn";
  if (value === "max_tokens") return "max_tokens";
  if (value === "refusal") return "refusal";
  return "unknown";
}

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

/**
 * Turns a thrown value into a code.
 *
 * Read by status rather than by message. A message is prose written by
 * somebody else, it changes without notice, and it frequently quotes the
 * request — which means the prompt, and sometimes the credential (INV-008).
 */
export function classify(thrown: unknown): {
  code: ProviderFailureCode;
  retryable: boolean;
} {
  const error = (thrown ?? {}) as { status?: unknown; name?: unknown };
  if (error.name === "AbortError") {
    return { code: "PROVIDER_CANCELLED", retryable: false };
  }
  const status = typeof error.status === "number" ? error.status : 0;
  if (status === 401 || status === 403) {
    return { code: "PROVIDER_NOT_AUTHORIZED", retryable: false };
  }
  if (status === 429) {
    return { code: "PROVIDER_RATE_LIMITED", retryable: true };
  }
  if (status === 400 || status === 404 || status === 422) {
    return { code: "PROVIDER_REQUEST_INVALID", retryable: false };
  }
  if (status === 529) {
    return { code: "PROVIDER_OVERLOADED", retryable: true };
  }
  return { code: "PROVIDER_UNAVAILABLE", retryable: status >= 500 };
}
